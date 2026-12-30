import { styleHints } from './style-store.js';
import { applyPersonalStyle } from './prompts/personal-style.js';
import {
  catalogKey,
  categories,
  requireValid,
  shortText,
  readState,
} from './core.js';
import { outfitSelection, outfitFitting } from './prompts/looks.js';
import {
  inspirationSelection,
  inspirationFitting,
} from './prompts/inspirations.js';

export function asDataUrl(bytes) {
  if (bytes.toBase64) return 'data:image/jpeg;base64,' + bytes.toBase64();
  const parts = [];
  for (let i = 0; i < bytes.length; i += 24576)
    parts.push(btoa(String.fromCharCode(...bytes.subarray(i, i + 24576))));
  return 'data:image/jpeg;base64,' + parts.join('');
}

const media = 'https://wardrobely-worker.hagayo.workers.dev/';
const bodyPhoto = media + 'profile/full-body.jpg';
export class ModelRequestError extends Error {
  constructor(code, httpStatus) {
    super('Generation unavailable');
    this.code = code;
    this.httpStatus = httpStatus;
  }
}
async function openai(env, path, body, ms) {
  const signal = AbortSignal.timeout(ms);
  try {
    const response = await fetch('https://api.openai.com/v1/' + path, {
      method: 'POST',
      redirect: 'manual',
      signal,
      headers: {
        Authorization: 'Bearer ' + env.OPENAI_API_KEY,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ ...body, store: false }),
    });
    if (!response.ok) {
      const error = await response.json().catch(() => null);
      const code = error?.error?.code;
      const known = [
        'insufficient_quota',
        'rate_limit_exceeded',
        'invalid_image',
        'invalid_json_schema',
        'model_not_found',
      ];
      throw new ModelRequestError(
        known.includes(code) ? code : 'http',
        response.status,
      );
    }
    return await response.json();
  } catch (error) {
    if (error instanceof ModelRequestError) throw error;
    if (
      signal.aborted ||
      error?.name === 'TimeoutError' ||
      error?.name === 'AbortError'
    )
      throw new ModelRequestError('timeout');
    throw new ModelRequestError(
      error instanceof SyntaxError ? 'response_json' : 'network',
    );
  }
}
async function style(env, items, request, history, reference) {
  const ids = {
    type: 'array',
    items: { type: 'string', enum: items.map((x) => x.id) },
  };
  const look = {
    type: 'object',
    additionalProperties: false,
    required: ['items', 'label'],
    properties: { items: ids, label: { type: 'string' } },
  };
  if (reference) {
    const coats = items.filter(x => x.category === 'coats').map(x => x.id);
    look.properties = {
      hasOuterwear: { type: 'boolean' },
      outerwearId: { type: 'string', enum: ['', ...coats] },
      ...look.properties,
      wearing: { type: 'string' },
    };
    look.required = Object.keys(look.properties);
  }
  const schema = {
    type: 'object',
    additionalProperties: false,
    properties: { excluded: ids, looks: { type: 'array', items: look } },
    required: ['excluded', 'looks'],
  };
  const photo = (url) => ({
    type: 'input_image',
    image_url: url,
    detail: 'low',
  });
  const words = (text) => ({ type: 'input_text', text });
  const hints = await styleHints(env.WARDROBE_BUCKET);
  const result = await openai(
    env,
    'responses',
    {
      model: 'gpt-5.4-mini',
      instructions:
        (reference ? inspirationSelection : outfitSelection) +
        (!reference && hints.personalStyle ? applyPersonalStyle : ''),

      input: [
        {
          role: 'user',
          content: [
            words(JSON.stringify({ request, history, ...hints })),
            ...(reference ? [{ ...photo(reference), detail: 'high' }] : []),
            photo(bodyPhoto),
            ...items.flatMap(({ id, category, description, image, shorts }) => [
              words(JSON.stringify({ id, category, description, shorts })),
              photo(media + image),
            ]),
          ],
        },
      ],
      text: {
        format: { type: 'json_schema', name: 'wardrobe', strict: true, schema },
      },
    },
    45000,
  );
  const message = result.output.find((x) => x.type === 'message');
  const plan = JSON.parse(
    message.content.find((x) => x.type === 'output_text').text,
  );
  if (!Array.isArray(plan.looks) || plan.looks.length !== (reference ? 1 : 3))
    return null;
  if (reference) requireValid(plan.excluded.length === 0);
  const allowed = new Map(
    items.filter((x) => !plan.excluded.includes(x.id)).map((x) => [x.id, x]),
  );
  const styles = new Set();
  const needsShoes = [...allowed.values()].some((x) => x.category === 'shoes');
  if (reference) {
    const look = plan.looks[0];
    const coat = allowed.get(look.outerwearId);
    if (typeof look.hasOuterwear !== 'boolean' ||
        (look.hasOuterwear ? coat?.category !== 'coats' : look.outerwearId !== ''))
      return null;
    if (look.items.some(id => allowed.get(id)?.category === 'coats' && id !== look.outerwearId))
      return null;
    if (coat) look.items = [coat.id, ...look.items.filter(id => id !== coat.id)];
  }
  return plan.looks.map(({ items: chosen, label, wearing }) => {
    if (reference) requireValid(shortText(wearing));
    requireValid(
      shortText(label) &&
        chosen.length >= 2 &&
        chosen.length <= categories.size,
    );
    const pieces = chosen.map((id) => allowed.get(id));
    requireValid(pieces.every(Boolean));
    const cats = new Set(pieces.map((x) => x.category));
    requireValid(
      cats.size === pieces.length &&
        cats.has('pants') &&
        (cats.has('shirts') || cats.has('sweaters')) &&
        (!needsShoes || cats.has('shoes')),
    );
    const identity = pieces
      .filter((x) => !['shoes', 'accessories'].includes(x.category))
      .map((x) => x.id)
      .sort()
      .join('/');
    requireValid(!styles.has(identity));
    styles.add(identity);
    return { pieces, label, wearing };
  });
}
async function renderOutfit(env, look, reference) {
  return renderPortrait(
    env,
    reference ? [reference] : look.pieces.map((x) => media + x.image),
    reference ? inspirationFitting : outfitFitting(look.wearing) +
      (look.pieces[0]?.category === 'coats' && look.wearing
        ? ' Image 2 is mandatory outerwear. Show it clearly over the selected base layer, preserving the jacket color, details and opening.'
        : ''),
  );
}
export async function renderPortrait(env, references, prompt) {
  const result = await openai(
    env,
    'images/edits',
    {
      model: 'gpt-image-2.5-flare',
      size: '1024x1536',
      quality: 'medium',
      output_format: 'jpeg',
      output_compression: 90,
      n: 1,
      images: [bodyPhoto, ...references].map((image_url) => ({ image_url })),
      prompt,
    },
    190000,
  );
  return new File([imageBytes(result)], 'outfit.jpg', { type: 'image/jpeg' });
}
export function imageBytes(result) {
  const data = result.data[0].b64_json;
  requireValid(typeof data === 'string' && data.length <= 16777216);
  const bytes =
    typeof Uint8Array.fromBase64 === 'function'
      ? Uint8Array.fromBase64(data)
      : Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
  return bytes;
}
async function verifyItems(bucket, catalog, plan) {
  const latest = await readState(bucket, catalogKey);
  if (latest.etag !== catalog.etag) {
    requireValid(
      plan.every((look) =>
        look.pieces.every((x) =>
          latest.value.items.some(
            (y) => y.id === x.id && y.available === true && y.image === x.image,
          ),
        ),
      ),
    );
  }
}
function availableItems(catalog) {
  return catalog.value.items.filter(
    (x) =>
      x.available === true &&
      categories.has(x.category) &&
      /^wardrobe\/[a-z]+\/[a-zA-Z0-9_-]+\.jpg$/.test(x.image),
  );
}

export {
  openai,
  bodyPhoto,
  media,
  style,
  renderOutfit,
  verifyItems,
  availableItems,
};
