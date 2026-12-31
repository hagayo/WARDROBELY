import { analyzeImage, data as words, editImage, photo, record, user, wardrobe } from '../../services/vision.js';
import { media } from '../../config/media.js';
import { hebrew, responseText } from '../../services/model-output.js';
import { critiquePrompt, editPrompt, upgradePrompt } from '../../prompts/critique.js';
import { garmentFile } from '../../services/garment-file.js';
import { asDataUrl, imageBytes } from '../../services/image-data.js';
import { StyleError } from '../../services/model-errors.js';

const string = { type: 'string' };

async function ask(env, name, instructions, content, properties) {
  const result = await analyzeImage(env, name, instructions, [user(content)], record(properties));
  if (result?.status === 'incomplete')
    throw new StyleError('incomplete', 'התקבלה תשובה חלקית.');
  const text = responseText(result, 'המודל לא הצליח להעריך את התמונה.');
  try {
    const answer = JSON.parse(text);
    if (!answer || result.error || result.status === 'failed') throw Error();
    return answer;
  } catch {
    throw new StyleError('format', 'מבנה התשובה שהתקבלה אינו תקין.');
  }
}

export async function critique(env, selfie, context) {
  const data = await ask(
    env,
    'outfit_critique',
    critiquePrompt,
    [words(context), photo(selfie, 'high')],
    {
      usable: { type: 'boolean' },
      score: { type: 'integer', minimum: 0, maximum: 10 },
      strengths: string,
      colors: string,
      fit: string,
      occasion: string,
      improvement: string,
    },
  );
  if (data.usable === false)
    return { retry: hebrew(data.strengths, 400, 'הנחיה לצילום') };
  if (
    data.usable !== true ||
    !Number.isInteger(data.score) ||
    data.score < 1 ||
    data.score > 10
  )
    throw new StyleError('score', 'לא התקבל ציון תקין ללוק.');
  return {
    score: data.score,
    strengths: hebrew(data.strengths, 400, 'מה עובד'),
    colors: hebrew(data.colors, 400, 'שילובי צבעים'),
    fit: hebrew(data.fit, 400, 'גזרה ופרופורציות'),
    occasion: context.occasion
      ? hebrew(data.occasion, 400, 'התאמה לאירוע')
      : '',
    improvement: hebrew(data.improvement, 400, 'הצעה לשיפור'),
  };
}

export async function selectSwap(env, selfie, context, items) {
  const refs = wardrobe(items);
  const data = await ask(
    env,
    'outfit_swap',
    upgradePrompt,
    [words(context), photo(selfie, 'high'), ...refs],
    {
      id: { type: 'string', enum: ['', ...items.map((x) => x.id)] },
      current: string,
      replacement: string,
      reason: string,
    },
  );
  const reason = hebrew(data.reason, 420, 'הסבר ההחלפה');
  if (data.id === '') return { reason };
  const item = items.find((x) => x.id === data.id);
  if (!item)
    throw new StyleError('not_available', 'הפריט שנבחר אינו זמין בארון.');
  return {
    item,
    reason,
    current: hebrew(data.current, 130, 'הפריט הנוכחי'),
    replacement: hebrew(data.replacement, 130, 'הפריט החלופי'),
  };
}

export async function editSelfie(env, selfie, swap) {
  const result = await editImage(env, [selfie, media + swap.item.image], editPrompt(swap.current));
  try {
    return garmentFile(imageBytes(result), { width: 1024, height: 1536 });
  } catch {
    throw new StyleError('edit', 'התקבלה הדמיה שאינה תקינה.');
  }
}

export const selfieUrl = async (file) =>
  asDataUrl(new Uint8Array(await file.arrayBuffer()));
