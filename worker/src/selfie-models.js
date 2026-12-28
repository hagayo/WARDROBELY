import { categories, requireValid, shortText } from './core.js';
import { garmentKinds } from './review-index.js';
import { openai, media, imageBytes, asDataUrl } from './models.js';
import { garmentFile } from './telegram.js';
import { identifyClothes, isolateClothes } from './prompts/selfies.js';

const fields = {
  category: { type: 'string', enum: garmentKinds },
  description: { type: 'string' },
  status: { type: 'string', enum: ['new', 'existing', 'possible', 'unclear'] },
  match: { type: 'string' },
};
const schema = {
  type: 'object',
  additionalProperties: false,
  required: ['items'],
  properties: {
    items: {
      type: 'array',
      maxItems: 12,
      items: {
        type: 'object',
        additionalProperties: false,
        properties: fields,
        required: Object.keys(fields),
      },
    },
  },
};

export async function identify(env, source, items) {
  const refs = items.flatMap(({ id, category, image, description, shorts }) => {
    requireValid(
      categories.has(category) &&
        /^wardrobe\/[a-z]+\/[a-zA-Z0-9_-]+\.jpg$/.test(image),
    );
    return [
      {
        type: 'input_text',
        text: JSON.stringify({ id, category, description, shorts }),
      },
      { type: 'input_image', image_url: media + image, detail: 'low' },
    ];
  });
  const result = await openai(
    env,
    'responses',
    {
      model: 'gpt-5.4-mini',
      instructions: identifyClothes,
      input: [
        {
          role: 'user',
          content: [
            {
              type: 'input_image',
              image_url: asDataUrl(source),
              detail: 'high',
            },
            ...refs,
          ],
        },
      ],
      text: {
        format: {
          type: 'json_schema',
          name: 'selfie_items',
          strict: true,
          schema,
        },
      },
    },
    45000,
  );
  const { items: pieces } = JSON.parse(
    result.output
      .find((x) => x.type === 'message')
      .content.find((x) => x.type === 'output_text').text,
  );
  requireValid(Array.isArray(pieces) && pieces.length <= 12);
  const seen = new Set();
  const rows = [];
  for (const { category, description, status, match } of pieces) {
    requireValid(
      garmentKinds.includes(category) &&
        fields.status.enum.includes(status) &&
        shortText(description) &&
        description.length <= 64 &&
        /[א-ת]/u.test(description) &&
        !/[\p{Cc}\p{Cf}@:<>/]/u.test(description),
    );
    const known = status === 'existing' || status === 'possible';
    const reference = known ? items.find((item) => item.id === match) : null;
    requireValid(known ? Boolean(reference) : match === '');
    const key = known
      ? 'match:' + match
      : category +
        ':' +
        description
          .normalize('NFKC')
          .replace(/[\p{P}\s]/gu, '')
          .toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    rows.push({
      category,
      description: description.trim(),
      status,
      match,
      matchImage: reference?.image,
      selected: status === 'new',
    });
  }
  return rows;
}

export async function isolate(env, sourceUrl, piece) {
  const result = await openai(
    env,
    'images/edits',
    {
      model: 'gpt-image-2.5-flare',
      images: [{ image_url: sourceUrl }],
      size: ['pants', 'coats'].includes(piece.category)
        ? '1024x1536'
        : '1024x1024',
      quality: 'medium',
      output_format: 'jpeg',
      output_compression: 90,
      n: 1,
      prompt: isolateClothes(piece),
    },
    190000,
  );
  // Reuse the upload parser and strip metadata before private review.
  return garmentFile(imageBytes(result));
}
