import { styleFailure } from './style-errors.js';
import { styleHints } from './style-store.js';
import { applyPersonalStyle } from './prompts/personal-style.js';
import {
  indexKey,
  limit,
  garmentKinds,
  garmentNames,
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
  asDataUrl,
  openai,
  bodyPhoto,
  media,
  renderPortrait,
} from './models.js';
import { claimPaid } from './quota.js';
import { purchaseAdvice, purchaseFitting, purchaseVerification, faceColorCheck } from './prompts/purchase.js';

const decisionNames = {
  buy: 'כדאי לקנות',
  skip: 'לא כדאי לקנות',
};
const pathFor = (id, kind) => 'purchases/' + id + '/' + kind + '.jpg';
async function changeReviews(bucket, apply) {
  for (let attempt = 0; attempt < 8; attempt++) {
    const { rows, etag } = await readReviews(bucket);
    const result = apply(rows);
    // One CAS moves a result between pending buttons and favorites. A new
    // check can displace only another pending result, never a favorite.
    const favorites = rows.filter((row) => row.liked === true);
    const pending = rows.filter((row) => row.liked !== true);
    const removed = [...favorites.splice(limit), ...pending.splice(limit)];
    const kept = [...favorites, ...pending];
    const saved = await bucket.put(
      indexKey,
      JSON.stringify({ version: 2, favorites, pending }),
      {
        onlyIf: etag ? { etagMatches: etag } : { etagDoesNotMatch: '*' },
        httpMetadata: { contentType: 'application/json' },
      },
    );
    if (!saved) continue;
    const keys = removed
      .filter(
        (x) =>
          /^[a-f0-9]{24}$/.test(x.id) && !kept.some((row) => row.id === x.id),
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
    if (entry.liked !== liked) {
      rows.splice(rows.indexOf(entry), 1);
      entry.liked = liked;
      rows.unshift(entry);
    }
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
  const entry = rows.find((row) => row.id === id);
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
  const receipt = await addItem(
    bucket,
    category,
    entry.tryon ? entry.garment : garmentNames[category],
    file,
    {
      purchaseId: id,
    },
  );
  return { ...current, category, ...receipt };
}
export async function publicReviews(bucket, key) {
  const rows = (await readReviews(bucket)).rows
    .filter((row) => row.liked === true)
    .slice(0, limit);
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

const string = { type: 'string' };
const fields = {
  category: { type: 'string', enum: [...garmentKinds, 'unclear'] },
  garment: string,
  similarId: string,
  items: { type: 'array', items: string },
};
async function analyze(env, source, items, preferences) {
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
      model: 'gpt-5.4-mini',
      instructions:
        purchaseAdvice + (hints.personalStyle ? applyPersonalStyle : ''),
      input: [
        {
          role: 'user',
          content: [
            data({ role: 'product' }),
            image(source),
            data({ role: 'wearer' }),
            image(bodyPhoto),
            data({ preferences, ...hints }),
            ...items.flatMap(({ id, category, description, shorts, image: path }) => [
              data({ role: 'wardrobe', id, category, description, shorts }),
              image(media + path, 'low'),
            ]),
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
  if (plan.category === 'unclear') return null;
  requireValid(
    garmentKinds.includes(plan.category) &&
      concise(plan.garment, 45) &&
      typeof plan.similarId === 'string' &&
      Array.isArray(plan.items) &&
      plan.items.length <= 5,
  );
  const pieces = [];
  const used = new Set([plan.category === 'shorts' ? 'pants' : plan.category]);
  for (const id of plan.items) {
    const item = items.find((x) => x.id === id);
    requireValid(item);
    if (used.has(item.category)) continue;
    used.add(item.category);
    pieces.push(item);
  }
  const similar = items.find(x => x.id === plan.similarId);
  if (plan.similarId)
    requireValid(similar && (similar.shorts ? 'shorts' : similar.category) === plan.category);
  for (const category of ['pants', 'shoes', 'shirts']) {
    if (category === 'shirts' && used.has('sweaters')) continue;
    requireValid(used.has(category) || !items.some(x => x.category === category));
  }
  return { pieces, similar, category: plan.category, garment: plan.garment, colors: hints.personalStyle?.colors };
}

function concise(value, max) {
  return shortText(value) && value.length <= max &&
    !/[\r\n]|למדוד|תמדוד|מדדת|כדאי למדוד|אולי|ייתכן|(?:^|\s)אם\s/.test(value);
}

async function verifyPurchase(env, source, preview, plan) {
  const { pieces, similar, garment, category } = plan;
  const reference = (role, image_url) => [
    { type: 'input_text', text: role },
    { type: 'input_image', image_url, detail: 'high' },
  ];
  const flag = { type: 'boolean' };
  const upper = ['shirts', 'sweaters', 'coats'].includes(category);
  const properties = {
    ...(upper ? {
      faceColor: { type: 'string', enum: ['flattering', 'neutral', 'betterShade', 'uncertain'] },
      alternativeShade: string,
    } : {}),
    reviewMatches: flag,
    productFit: { type: 'string', enum: ['match', 'mismatch', 'uncertain'] },
    complements: { type: 'string', enum: ['match', 'minor', 'mismatch', 'uncertain'] },
    similarMatches: flag,
    decision: { type: 'string', enum: Object.keys(decisionNames) },
    reason: string, combination: string, similarName: string,
  };
  const response = await openai(env, 'responses', {
    model: 'gpt-5.4-mini',
    instructions: purchaseVerification + (upper ? faceColorCheck : ''),
    input: [{ role: 'user', content: [
      ...reference('product', source),
      ...(preview ? reference('try-on', asDataUrl(preview.data)) : []),
      ...reference('wearer', bodyPhoto),
      ...pieces.flatMap(x => reference('complement', media + x.image)),
      ...(similar ? reference('similar', media + similar.image) : []),
      { type: 'input_text', text: JSON.stringify({ garment, category, colors: plan.colors }) },
    ] }],
    text: { format: {
      type: 'json_schema', name: 'purchase_verification', strict: true,
      schema: {
        type: 'object', additionalProperties: false,
        properties, required: Object.keys(properties),
      },
    } },
  }, 30000);
  const stop = (code, message) => {
    console.warn('purchase-verification', code);
    return { status: 'failed', message };
  };
  if (response.status && response.status !== 'completed')
    return stop('incomplete', 'שירות האימות לא השלים את הבדיקה. לא נשמרה תוצאה.');
  const content = response.output?.find(x => x.type === 'message')?.content;
  const answer = content?.find(x => x.type === 'output_text');
  if (!answer?.text)
    return stop('no_answer', 'שירות האימות לא החזיר תשובה. לא נשמרה תוצאה.');
  const check = JSON.parse(answer.text);
  if (check.reviewMatches !== true)
    return stop('product_identification', 'זיהוי הבגד לא תאם לתמונה המקורית. ההמלצה וההדמיה לא נשמרו.');
  let withheld;
  if (preview && check.productFit !== 'match') {
    console.warn('purchase-verification', 'product_fit');
    withheld = 'ההדמיה הוסתרה כי לא ניתן היה לאמת את הבגד שבה.';
  } else if (preview && !['match', 'minor'].includes(check.complements)) {
    console.warn('purchase-verification', 'complements');
    withheld = 'ההדמיה הוסתרה כי לא ניתן היה לאמת את פריטי הארון שבה.';
  }
  requireValid(Object.hasOwn(decisionNames, check.decision) &&
    concise(check.reason, 80) && concise(check.combination, 90) &&
    typeof check.similarMatches === 'boolean' &&
    (!check.similarMatches || (similar && concise(check.similarName, 40))));
  let alternative = '';
  if (upper && check.faceColor === 'betterShade') {
    const shade = check.alternativeShade;
    if (concise(shade, 28) && /^[א-ת][א-ת ׳״'־-]*$/.test(shade) && !garment.includes(shade.trim())) {
      alternative = 'לגוון הפנים שלך עדיף אותו דגם בצבע ' + shade.trim() + '.';
    }
  }
  const overlap = check.similarMatches
    ? 'כבר יש לך פריט דומה - ' + check.similarName
    : 'לא נמצא פריט דומה בארון הזמין.';
  const review = {
    garment, category, verdict: decisionNames[check.decision],
    summary: check.reason,
    advice: [check.reason, check.combination, overlap, alternative].filter(Boolean).join('\n'),
  };
  return { status: 'verified', review, withheld };
}

// A direct save only writes a sanitized original. No fitting, quota or Images binding.
export async function saveFavorite(bucket, id, file) {
  requireValid(/^[a-f0-9]{24}$/.test(id));
  const original = pathFor(id, 'original');
  await createImage(bucket, original, await jpeg(file));
  await changeReviews(bucket, (rows) => {
    if (rows.some((row) => row.id === id)) return;
    rows.unshift({
      id,
      original,
      createdAt: new Date().toISOString(),
      garment: 'פריט שמור',
      liked: true,
    });
  });
}

// A completed check remains private until the owner taps the heart.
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
  let plan;
  try {
    plan = await analyze(env, source, availableItems(catalog), preferences);
  } catch (error) {
    const detail = styleFailure('analysis', error, 'purchase');
    return {
      status: 'failed',
      message: 'ניתוח הבגד נכשל. ' +
        (error instanceof Response || error instanceof SyntaxError || error instanceof TypeError
          ? 'לא ניתן לאמת את ההמלצה או את פריטי הארון שנבחרו.'
          : detail),
    };
  }
  if (!plan) return { status: 'unclear' };
  const { pieces } = plan;
  let review, withheld;
  let preview, failure;
  try {
    preview = await jpeg(
      await renderPortrait(
        env,
        [source, ...pieces.map(x => media + x.image)],
        purchaseFitting + '\n' + JSON.stringify({
          product: plan.garment,
          category: plan.category,
          complements: pieces.map(({ category, description }) => ({ category, description })),
        }),
      ),
    );
  } catch (error) {
    failure = styleFailure('fitting', error, 'purchase');
  }
  try {
    const result = await verifyPurchase(env, source, preview, plan);
    if (result.status === 'failed') return result;
    ({ review, withheld } = result);
  } catch (error) {
    return { status: 'failed', message: 'אימות התוצאה מול התמונה נכשל. ' +
      styleFailure('verification', error, 'purchase') };
  }
  // A changed closet can invalidate even a negative similarity finding.
  requireValid((await bucket.head(catalogKey))?.etag === catalog.etag, 409);
  if (failure || withheld) {
    // Return advice in the owner chat only. Never publish an incomplete review.
    return {
      status: 'failed',
      message: [
        review.verdict + ' · ' + review.garment,
        review.advice,
        withheld || 'יצירת ההדמיה נכשלה. ' + failure,
      ].join('\n\n'),
    };
  }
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
