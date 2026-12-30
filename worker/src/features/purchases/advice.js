import { bodyPhoto, media } from '../../config/media.js';
import { analysisModel, analysisTimeoutMs } from '../../config/models.js';
import { openai } from '../../integrations/openai.js';
import { applyPersonalStyle } from '../../prompts/personal-style.js';
import { purchaseAdvice } from '../../prompts/purchase.js';
import { styleHints } from '../../repositories/personal-style.js';
import { garmentKinds } from '../../repositories/review-index.js';
import { asDataUrl } from '../../services/image-data.js';
import { requireValid } from '../../shared/http.js';
import { shortText } from '../../shared/values.js';

const decisionNames = {
  buy: 'כדאי לקנות',
  skip: 'לא כדאי לקנות',
};

const string = { type: 'string' };
const fields = {
  wornByPerson: { type: 'boolean' },
  category: { type: 'string', enum: [...garmentKinds, 'unclear'] },
  garment: string,
  similarId: string,
  decision: { type: 'string', enum: Object.keys(decisionNames) },
  reason: string,
  combination: string,
  similarName: string,
  alternativeShade: string,
};
async function analyze(env, source, preview, items, preferences) {
  const image = (image_url, detail = 'high') => ({
    type: 'input_image',
    image_url,
    detail,
  });
  const data = (value) => ({ type: 'input_text', text: JSON.stringify(value) });
  const hints = await styleHints(env.WARDROBE_BUCKET);
  const response = await openai(
    env,
    'responses',
    {
      model: analysisModel,
      instructions:
        purchaseAdvice + (hints.personalStyle ? applyPersonalStyle : ''),
      input: [
        {
          role: 'user',
          content: [
            data({ role: 'wearer', context: 'Owner and existing wardrobe only. No purchase candidate here.' }),
            image(bodyPhoto),
            data({ role: 'try-on' }),
            image(asDataUrl(preview.data)),
            data({ preferences, ...hints }),
            ...items.flatMap(({ id, category, description, shorts, image: path }) => [
              data({ role: 'wardrobe', id, category, description, shorts }),
              image(media + path, 'low'),
            ]),
          ],
        },
        {
          role: 'user',
          content: [
            { type: 'input_text', text: 'PRODUCT - זה הבגד שאני שוקל לקנות. זהה את הבגד ואת צבעו רק בתמונה המצורפת כאן.' },
            image(source),
          ],
        },
      ],
      text: {
        format: {
          type: 'json_schema',
          name: 'purchase_review',
          strict: true,
          schema: {
            type: 'object',
            additionalProperties: false,
            properties: fields,
            required: Object.keys(fields),
          },
        },
      },
    },
    analysisTimeoutMs,
  );
  const answer = response.output
    .find((x) => x.type === 'message')
    ?.content.find((x) => x.type === 'output_text');
  const plan = JSON.parse(answer.text);
  if (plan.category === 'unclear') return null;
  requireValid(
    garmentKinds.includes(plan.category) &&
      concise(plan.garment, 45) &&
      typeof plan.similarId === 'string',
  );
  const similar = items.find(x => x.id === plan.similarId);
  if (plan.similarId)
    requireValid(similar && (similar.shorts ? 'shorts' : similar.category) === plan.category);
  return purchaseReview(plan, similar);
}

function concise(value, max) {
  return shortText(value) && value.length <= max &&
    !/[\r\n]|למדוד|תמדוד|מדדת|כדאי למדוד|אולי|ייתכן|(?:^|\s)אם\s/.test(value);
}

function purchaseReview(plan, similar) {
  const { garment, category, decision, reason, combination, similarName, alternativeShade } = plan;
  const review = { garment, category };
  if (typeof plan.wornByPerson === 'boolean') review.wornByPerson = plan.wornByPerson;
  // Missing or unusable copy must not block a fitting with valid item references.
  if (!Object.hasOwn(decisionNames, decision) || !concise(reason, 80)) return review;
  const lines = [reason];
  if (concise(combination, 90)) lines.push(combination);
  if (!similar) lines.push('לא נמצא פריט דומה בארון הזמין.');
  else if (concise(similarName, 40)) lines.push('כבר יש לך פריט דומה - ' + similarName);
  if (['shirts', 'sweaters', 'coats'].includes(category) &&
      concise(alternativeShade, 28) && /^[א-ת][א-ת ׳״'־-]*$/.test(alternativeShade) &&
      !garment.includes(alternativeShade.trim())) {
    lines.push('לגוון הפנים שלך עדיף אותו דגם בצבע ' + alternativeShade.trim() + '.');
  }
  return { ...review, verdict: decisionNames[decision], summary: reason, advice: lines.join('\n') };
}

export function purchaseCaption(entry) {
  return entry.verdict
    ? entry.verdict + ' · ' + entry.garment + '\n\n' + entry.advice
    : entry.garment;
}

export { analyze };
