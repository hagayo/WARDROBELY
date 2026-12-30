import {
  catalogKey,
  requireValid,
  digest,
  readState,
  jpeg,
  createImage,
  localDate,
} from './core.js';
import { allocateBatch } from './grants.js';
import { publish } from './archive.js';
import { sendImage, downloadGarment } from './telegram.js';
import { monthlyRequestLimit, claimPaid } from './quota.js';
import {
  media,
  openai,
  asDataUrl,
  style,
  renderOutfit,
  verifyItems,
  availableItems,
} from './models.js';

import { checkInspiration } from './prompts/inspirations.js';

const libraryLimit = 30;
const libraryIndex = (kind) => 'inspirations/' + kind + '/index.json';

async function readLibrary(bucket, kind) {
  const object = await bucket.get(libraryIndex(kind));
  const rows = object ? await object.json() : [];
  requireValid(Array.isArray(rows), 503);
  return { rows, etag: object?.etag };
}

// The two indexes rotate independently. Only remove objects from this library
// after a conditional write has made the new index visible.
async function saveLibraryPhoto(bucket, kind, inspirationId, file) {
  const folder = 'inspirations/' + kind + '/';
  const image = folder + inspirationId + '.jpg';
  const entry = { inspirationId, image, createdAt: new Date().toISOString() };
  if (kind === 'tryons') entry.source = 'inspiration_exact';
  await createImage(bucket, image, await jpeg(file));
  for (let attempt = 0; attempt < 6; attempt++) {
    const { rows, etag } = await readLibrary(bucket, kind);
    if (rows.some((row) => row.image === image)) return image;
    const next = [entry, ...rows];
    const expired = next.splice(libraryLimit);
    const saved = await bucket.put(libraryIndex(kind), JSON.stringify(next), {
      onlyIf: etag ? { etagMatches: etag } : { etagDoesNotMatch: '*' },
      httpMetadata: { contentType: 'application/json' },
    });
    if (!saved) continue;
    const keys = expired
      .map((row) => row.image)
      .filter(
        (key) =>
          typeof key === 'string' &&
          key.startsWith(folder) &&
          /^[a-zA-Z0-9_-]+\.jpg$/.test(key.slice(folder.length)) &&
          !next.some((row) => row.image === key),
      );
    if (keys.length)
      await bucket
        .delete(keys)
        .catch(() => console.warn('Inspiration cleanup incomplete', kind));
    return image;
  }
  throw Error('Library is busy');
}

async function exactVersion(env, id, reference) {
  const photo = await renderOutfit(env, null, reference);
  const key = await saveLibraryPhoto(env.WARDROBE_BUCKET, 'tryons', id, photo);
  try {
    await sendImage(env, key, 'אני בלוק המקורי', { inline_keyboard: [] });
    return 'הלוק המקורי נשמר בחדר המדידות';
  } catch {
    return 'הלוק המקורי נשמר בחדר המדידות. השליחה לטלגרם נכשלה';
  }
}

async function matchesInspiration(env, reference, photo, pieces) {
  const image = (image_url, detail = 'high') => ({ type: 'input_image', image_url, detail });
  const response = await openai(env, 'responses', {
    model: 'gpt-5.4-mini',
    instructions: checkInspiration,
    input: [{ role: 'user', content: [
      image(reference),
      image(asDataUrl(new Uint8Array(await photo.arrayBuffer()))),
      ...pieces.map(x => image(media + x.image, 'low')),
    ] }],
    text: { format: {
      name: 'inspiration_check', type: 'json_schema', strict: true,
      schema: {
        type: 'object', additionalProperties: false,
        properties: { focalMatch: { type: 'boolean' }, piecesMatch: { type: 'boolean' } },
        required: ['focalMatch', 'piecesMatch'],
      },
    } },
  }, 30000);
  if (response.status && response.status !== 'completed') return false;
  const answer = response.output.find(x => x.type === 'message')
    ?.content.find(x => x.type === 'output_text');
  if (!answer) return false;
  const result = JSON.parse(answer.text);
  return result.focalMatch === true && result.piecesMatch === true;
}

async function similarVersion(env, id, reference, date) {
  const bucket = env.WARDROBE_BUCKET;
  const catalog = await readState(bucket, catalogKey);
  const items = availableItems(catalog);
  if (
    !items.some((x) => x.category === 'pants') ||
    !items.some((x) => ['shirts', 'sweaters'].includes(x.category))
  )
    return 'חסרים פריטים זמינים בארון';
  const plan = await style(env, items, 'התאמה לתמונת השראה', {}, reference);
  if (!plan) return 'לא נמצאה התאמה מספקת בארון';
  const [look] = plan;
  const photo = await renderOutfit(env, look);
  if (!(await matchesInspiration(env, reference, photo, look.pieces)))
    return 'ההדמיה לא תאמה מספיק להשראה ולפריטי הארון ולכן לא נשמרה.';
  await verifyItems(bucket, catalog, plan);
  const batch = await allocateBatch(bucket, date, id);
  const form = new FormData();
  form.set('image', photo);
  form.set('label', look.label);
  for (let attempt = 0; ; attempt++) {
    try {
      const result = await publish(form, env, batch, id);
      return result.status === 201 &&
        result.headers.get('X-Telegram-Delivery') !== '1/1'
        ? 'הלוק מהארון נשמר. השליחה לטלגרם נכשלה'
        : 'הלוק מהארון נשמר לפי תאריך';
    } catch (error) {
      if (error.status !== 409 || attempt >= 2) throw error;
    }
  }
}

async function runInspiration(env, upload, kind, file, finish) {
  const bucket = env.WARDROBE_BUCKET;
  if (!env.OPENAI_API_KEY) return 'יצירת לוקים בתשלום עדיין לא הופעלה';
  if (!(await bucket.head('profile/full-body.jpg'))) return 'חסרה תמונת גוף';
  const source = await downloadGarment(env, file);
  const date = localDate();
  // The private upload identity, not a Telegram click, is the billing unit.
  const id =
    'insp_' +
    (await digest(new TextEncoder().encode('inspiration:' + upload))).slice(
      0,
      24,
    );
  const slot = await claimPaid(bucket, id, date);
  if (slot === 'limit')
    return 'הגעת למכסה של ' + monthlyRequestLimit + ' בקשות החודש';
  if (slot === 'duplicate') return 'הבקשה כבר טופלה. בדוק את ההשראות באתר';
  const key = await saveLibraryPhoto(bucket, 'originals', id, source);
  const reference = media + key;
  await finish(
    kind === 'both' ? 'מכין את שתי הגרסאות…' : 'מכין את הלוק…',
  ).catch(() => {});
  const jobs = [];
  if (kind !== 'similar')
    jobs.push({ label: 'הלוק המקורי', task: exactVersion(env, id, reference) });
  if (kind !== 'exact')
    jobs.push({
      label: 'הלוק מהארון',
      task: similarVersion(env, id, reference, date),
    });
  const results = await Promise.allSettled(jobs.map((job) => job.task));
  return results
    .map((r, i) =>
      r.status === 'fulfilled' ? r.value : 'יצירת ' + jobs[i].label + ' נכשלה',
    )
    .join('\n');
}

export { libraryLimit, readLibrary, runInspiration };
