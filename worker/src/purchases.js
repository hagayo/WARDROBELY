import {
  indexKey,
  limit,
  garmentKinds,
  reviewKind,
  readReviews,
} from './review-index.js';
import { cleanItemPhoto } from './item-photo.js';
import { addItem } from './catalog.js';
import {
  catalogKey,
  readState,
  requireValid,
  jpeg,
  createImage,
  localDate,
  shortText,
  json,
  headers,
} from './core.js';
import {
  availableItems,
  verifyItems,
  openai,
  bodyPhoto,
  media,
  renderPortrait,
} from './models.js';
import { claimPaid } from './quota.js';
import { purchaseAdvice, purchaseFitting } from './prompts/purchase.js';

const decisionNames = {
  buy: 'כדאי לקנות',
  consider: 'כדאי למדוד שוב',
  skip: 'הייתי מוותר',
};
const pathFor = (id, kind) => 'purchases/' + id + '/' + kind + '.jpg';
async function changeReviews(bucket, apply) {
  for (let attempt = 0; attempt < 8; attempt++) {
    const { rows, etag } = await readReviews(bucket);
    const result = apply(rows);
    const removed = rows.splice(limit);
    const saved = await bucket.put(indexKey, JSON.stringify(rows), {
      onlyIf: etag ? { etagMatches: etag } : { etagDoesNotMatch: '*' },
      httpMetadata: { contentType: 'application/json' },
    });
    if (!saved) continue;
    const keys = removed
      .filter(
        (x) =>
          /^[a-f0-9]{24}$/.test(x.id) && !rows.some((row) => row.id === x.id),
      )
      .flatMap((x) => ['original', 'tryon'].map((k) => pathFor(x.id, k)));
    if (keys.length)
      await bucket
        .delete(keys)
        .catch(() => console.warn('Purchase cleanup incomplete'));
    return result;
  }
  throw json({ error: 'Review state changed' }, 409);
}
export async function selectReview(bucket, id, liked) {
  requireValid(typeof liked === 'boolean');
  const review = await changeReviews(bucket, (rows) => {
    const entry = rows.find((x) => x.id === id);
    requireValid(entry, 404);
    entry.liked = liked;
    return entry;
  });
  return describeReview(review, (await readState(bucket, catalogKey)).value);
}
function describeReview(entry, catalog) {
  return {
    ...entry,
    category: reviewKind(entry),
    ...catalog.purchaseReceipts?.[entry.id],
  };
}
export async function buyReview(env, id, kind) {
  const bucket = env.WARDROBE_BUCKET;
  const { rows } = await readReviews(bucket);
  const entry = rows.slice(0, limit).find((row) => row.id === id);
  requireValid(entry && entry.original === pathFor(id, 'original'), 404);
  const current = describeReview(
    entry,
    (await readState(bucket, catalogKey)).value,
  );
  if (current.itemId) return current;
  requireValid(
    !kind || (!current.category && garmentKinds.includes(kind)),
    400,
  );
  const category = current.category || kind;
  requireValid(category, 422, 'Choose a category');
  const original = await bucket.get(entry.original);
  requireValid(original, 404);
  const source = new File([await original.arrayBuffer()], 'original.jpg', {
    type: 'image/jpeg',
  });
  const file = await cleanItemPhoto(env.WARDROBE_IMAGES, source);
  const receipt = await addItem(bucket, category, entry.garment, file, {
    purchaseId: id,
  });
  return { ...current, category, ...receipt };
}
export async function publicReviews(bucket, key) {
  const rows = (await readReviews(bucket)).rows.slice(0, limit);
  if (key === indexKey) {
    if (!rows.length) return json([]);
    const { value } = await readState(bucket, catalogKey);
    return json(rows.map((entry) => describeReview(entry, value)));
  }
  requireValid(
    /^purchases\/[a-f0-9]{24}\/(original|tryon)\.jpg$/.test(key) &&
      rows.some((row) => row.original === key || row.tryon === key),
    404,
  );
  const file = await bucket.get(key);
  requireValid(file, 404);
  return new Response(file.body, {
    headers: { ...headers, 'Content-Type': 'image/jpeg', ETag: file.httpEtag },
  });
}

function asDataUrl(bytes) {
  if (bytes.toBase64) return 'data:image/jpeg;base64,' + bytes.toBase64();
  const parts = [];
  for (let i = 0; i < bytes.length; i += 24576)
    parts.push(btoa(String.fromCharCode(...bytes.subarray(i, i + 24576))));
  return 'data:image/jpeg;base64,' + parts.join('');
}
const string = { type: 'string' };
const fields = {
  decision: {
    type: 'string',
    enum: [...Object.keys(decisionNames), 'unclear'],
  },
  category: { type: 'string', enum: [...garmentKinds, 'unclear'] },
  garment: string,
  summary: string,
  advice: string,
  items: { type: 'array', items: string },
};
async function analyze(env, source, items, preferences) {
  const image = (image_url, detail = 'high') => ({
    type: 'input_image',
    image_url,
    detail,
  });
  const data = (value) => ({ type: 'input_text', text: JSON.stringify(value) });
  const response = await openai(
    env,
    'responses',
    {
      model: 'gpt-5.4-mini',
      instructions: purchaseAdvice,
      input: [
        {
          role: 'user',
          content: [
            image(bodyPhoto),
            image(source),
            data({ preferences }),
            ...items.flatMap(
              ({ id, category, image: path, description, shorts }) => [
                data({ id, category, description, shorts }),
                image(media + path, 'low'),
              ],
            ),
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
    45000,
  );
  const answer = response.output
    .find((x) => x.type === 'message')
    ?.content.find((x) => x.type === 'output_text');
  const plan = JSON.parse(answer.text);
  if (plan.decision === 'unclear') return null;
  requireValid(
    Object.hasOwn(decisionNames, plan.decision) &&
      garmentKinds.includes(plan.category) &&
      shortText(plan.garment) &&
      plan.garment.length <= 80 &&
      shortText(plan.summary) &&
      plan.summary.length <= 120 &&
      typeof plan.advice === 'string' &&
      plan.advice.trim() &&
      plan.advice.length <= 700 &&
      Array.isArray(plan.items) &&
      plan.items.length <= 5,
  );
  const pieces = plan.items.map((id) => items.find((x) => x.id === id));
  requireValid(
    pieces.every(Boolean) &&
      new Set(pieces.map((x) => x.category)).size === pieces.length,
  );
  return {
    pieces,
    category: plan.category,
    garment: plan.garment,
    verdict: decisionNames[plan.decision],
    summary: plan.summary,
    advice: plan.advice,
  };
}

// Paid work is claimed once per original upload. Only complete pairs become visible.
export async function reviewGarment(env, id, file) {
  requireValid(/^[a-f0-9]{24}$/.test(id));
  const bucket = env.WARDROBE_BUCKET;
  if (!env.OPENAI_API_KEY || !(await bucket.head('profile/full-body.jpg')))
    return { status: 'unavailable' };
  const catalog = await readState(bucket, catalogKey);
  const prefs = await bucket.get('preferences.json');
  const preferences = prefs ? await prefs.json() : {};
  const original = await jpeg(file);
  const slot = await claimPaid(bucket, 'purchase:' + id, localDate());
  if (slot !== 'ok') return { status: slot };
  const source = asDataUrl(original.data);
  const plan = await analyze(env, source, availableItems(catalog), preferences);
  if (!plan) return { status: 'unclear' };
  const { pieces, ...review } = plan;
  const preview = await jpeg(
    await renderPortrait(
      env,
      [source, ...pieces.map((x) => media + x.image)],
      purchaseFitting,
    ),
  );
  await verifyItems(bucket, catalog, [plan]);
  const entry = {
    id,
    createdAt: new Date().toISOString(),
    ...review,
    liked: false,
    original: pathFor(id, 'original'),
    tryon: pathFor(id, 'tryon'),
  };
  // Do not remove a committed pair if the final R2 response was lost.
  await createImage(bucket, entry.original, original, false);
  const staged = [entry.original];
  try {
    await createImage(bucket, entry.tryon, preview, false);
    staged.push(entry.tryon);
    await changeReviews(bucket, (rows) => {
      requireValid(!rows.some((x) => x.id === id), 409);
      rows.unshift(entry);
    });
  } catch (error) {
    const state = await readReviews(bucket);
    const saved = state.rows.find((row) => row.id === id);
    if (saved) return { status: 'saved', entry: saved };
    await bucket
      .delete(staged)
      .catch(() => console.warn('Unindexed review cleanup failed'));
    throw error;
  }
  return { status: 'saved', entry };
}
