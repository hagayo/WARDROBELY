import { extractPurchase, withPhotoLease, purchasedItem, replacePurchasePhoto } from './purchase-photo.js';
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
import { purchaseAdvice, purchaseFitting } from './prompts/purchase.js';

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
  const description = entry.tryon ? entry.garment : garmentNames[category];
  const commit = async (file, isolated = false) => {
    const receipt = await addItem(bucket, category, description, file, { purchaseId: id, isolated });
    return { ...current, category, ...receipt };
  };
  if (entry.wornByPerson !== true)
    return commit(await cleanItemPhoto(env.WARDROBE_IMAGES, source));
  return withPhotoLease(bucket, id, async catalog => {
    const latest = describeReview(entry, catalog);
    if (latest.itemId) return latest;
    return commit(await extractPurchase(env, source, category, description), true);
  });
}

export async function repairPurchase(env, id, confirmed) {
  const bucket = env.WARDROBE_BUCKET;
  return withPhotoLease(bucket, id, async catalog => {
    const { receipt, item } = purchasedItem(catalog, id);
    if (receipt.isolated) return 'done';
    if (!confirmed) return 'confirm';
    const entry = (await readReviews(bucket)).rows.find(x => x.id === id);
    const original = entry?.original === pathFor(id, 'original') && await bucket.get(entry.original);
    const source = original || await bucket.get(item.image);
    requireValid(source, 404);
    const file = new File([await source.arrayBuffer()], 'source.jpg', { type: 'image/jpeg' });
    const photo = await extractPurchase(env, file, receipt.category, item.description);
    await replacePurchasePhoto(bucket, id, item, photo);
    return 'updated';
  });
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
      model: 'gpt-5.4-mini',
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
      typeof plan.similarId === 'string',
  );
  const similar = items.find(x => x.id === plan.similarId);
  if (plan.similarId)
    requireValid(similar && (similar.shorts ? 'shorts' : similar.category) === plan.category);
  return purchaseReview(plan, similar);
}

// Two of the 16 edit inputs belong to the wearer and the product.
// Rotate across categories so a large set of shirts cannot crowd out shoes.
function fittingOptions(items) {
  const groups = ['shirts', 'pants', 'shoes', 'sweaters', 'accessories']
    .map(category => items.filter(x => x.category === category));
  const options = [];
  for (let i = 0; options.length < 14 && groups.some(group => i < group.length); i++) {
    for (const group of groups) {
      if (group[i] && options.length < 14) options.push(media + group[i].image);
    }
  }
  return options;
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
export async function reviewGarment(env, id, file, deliver) {
  requireValid(/^[a-f0-9]{24}$/.test(id));
  const bucket = env.WARDROBE_BUCKET;
  if (!env.OPENAI_API_KEY || !(await bucket.head('profile/full-body.jpg')))
    return { status: 'unavailable' };
  const catalog = await readState(bucket, catalogKey);
  const original = await jpeg(file);
  const slot = await claimPaid(bucket, 'purchase:' + id, localDate());
  if (slot !== 'ok') return { status: slot };
  const source = asDataUrl(original.data);
  const items = availableItems(catalog);
  let preview;
  try {
    preview = await jpeg(await renderPortrait(env, [source, ...fittingOptions(items)], purchaseFitting));
  } catch (error) {
    return { status: 'failed', message: 'יצירת ההדמיה נכשלה. ' + styleFailure('fitting', error, 'purchase') };
  }
  let messageId;
  try {
    messageId = await deliver(preview.data);
    requireValid(Number.isSafeInteger(messageId) && messageId > 0);
  } catch {
    return { status: 'failed', message: 'שליחת ההדמיה לא אושרה בטלגרם. לא הופעל ניתוח.' };
  }
  let review, notice;
  try {
    const prefs = await bucket.get('preferences.json');
    review = await analyze(env, source, preview, items, prefs ? await prefs.json() : {});
    if (!review?.verdict) notice = 'ההדמיה נשלחה. לא התקבלה המלצה ברורה.';
  } catch (error) {
    notice = 'ההדמיה נשלחה. ניתוח הבגד נכשל. ' + styleFailure('analysis', error, 'purchase');
  }
  review ??= { garment: 'פריט לבדיקה' };
  try {
    const saved = await storeFitting(bucket, id, review, original, preview);
    return { ...saved, messageId, notice };
  } catch {
    console.warn('Purchase storage not confirmed');
    return { status: 'unsaved', entry: review, messageId, notice };
  }
}

async function storeFitting(bucket, id, review, original, preview) {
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
