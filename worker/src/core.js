const catalogKey = 'wardrobe/catalog.json',
  archiveKey = 'archive/index.json';
const categories = new Map(
  Object.entries({
    shirts: 'shirt',
    pants: 'pants',
    coats: 'coat',
    sweaters: 'sweater',
    shoes: 'shoes',
    accessories: 'accessory',
  }),
);
const headers = {
  'Access-Control-Allow-Origin': 'https://hagayo.github.io',
  'Access-Control-Allow-Methods': 'GET, POST, PATCH, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'Authorization, Content-Type',
  'X-Content-Type-Options': 'nosniff',
  'Cache-Control': 'no-store',
};
const json = (value, status = 200) => Response.json(value, { headers, status });
function requireValid(condition, status = 400, message = 'Invalid request') {
  if (!condition) throw json({ error: message }, status);
}
const shortText = (value) =>
  typeof value === 'string' && value.trim().length > 0 && value.length <= 240;
const digest = async (bytes) =>
  Array.from(
    new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)),
    (b) => b.toString(16).padStart(2, '0'),
  ).join('');
function matches(header, secret) {
  if (!secret || secret.length < 32) return false;
  const encode = (s) => new TextEncoder().encode(s);
  const a = encode(header || ''),
    b = encode('Bearer ' + secret);
  return a.length === b.length && crypto.subtle.timingSafeEqual(a, b);
}
async function readState(bucket, key) {
  const object = await bucket.get(key);
  requireValid(object, 503, 'Missing state');
  return { value: await object.json(), etag: object.etag };
}
async function saveState(bucket, key, state) {
  const saved = await bucket.put(key, JSON.stringify(state.value), {
    onlyIf: { etagMatches: state.etag },
    httpMetadata: { contentType: 'application/json' },
  });
  requireValid(saved, 409, 'State changed. Reload before retrying.');
}
async function jpeg(file) {
  requireValid(file instanceof File && file.type === 'image/jpeg', 415);
  requireValid(file.size > 10 && file.size <= 12 * 1024 * 1024, 413);
  const data = new Uint8Array(await file.arrayBuffer());
  requireValid(
    data[0] === 255 &&
      data[1] === 216 &&
      data[2] === 255 &&
      data.at(-2) === 255 &&
      data.at(-1) === 217,
    415,
  );
  return { data, hash: await digest(data) };
}
async function createImage(bucket, key, image, allowReplay = true) {
  const saved = await bucket.put(key, image.data, {
    onlyIf: { etagDoesNotMatch: '*' },
    customMetadata: { sha256: image.hash },
    httpMetadata: { contentType: 'image/jpeg' },
  });
  if (!saved)
    requireValid(
      allowReplay &&
        (await bucket.head(key))?.customMetadata?.sha256 === image.hash,
      409,
      'Image conflict',
    );
}
const batchPattern = /^\d{4}-\d{2}-\d{2}-(?!00)\d{2}$/;
function validateBatch(batch) {
  requireValid(typeof batch === 'string' && batchPattern.test(batch));
  const date = batch.slice(0, 10);
  requireValid(new Date(date).toJSON()?.slice(0, 10) === date);
  return date;
}
const imageKey = (batch, n) => 'archive/' + batch + '/outfit-' + n + '.jpg';

function localDate() {
  return new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'Asia/Jerusalem',
  }).format(new Date());
}
const initialDocuments = {
  'selections.json': [],
  'ratings.json': [],
  'preferences.json': {},
};
async function ensureDocuments(bucket) {
  await Promise.all(
    Object.entries(initialDocuments).map(async ([key, value]) => {
      if (!(await bucket.head(key)))
        await bucket.put(key, JSON.stringify(value), {
          onlyIf: { etagDoesNotMatch: '*' },
          httpMetadata: { contentType: 'application/json' },
        });
    }),
  );
}
async function updateList(bucket, key, apply) {
  for (let i = 0; i < 4; i++) {
    const state = await readState(bucket, key);
    requireValid(Array.isArray(state.value), 503);
    state.value = apply(state.value);
    try {
      await saveState(bucket, key, state);
      return;
    } catch (e) {
      if (e.status !== 409 || i === 3) throw e;
    }
  }
}
async function changeRecords(bucket, key, apply) {
  for (let attempt = 0; attempt < 6; attempt++) {
    const old = await bucket.get(key);
    const records = old ? await old.json() : {};
    const now = Date.now();
    for (const id of Object.keys(records))
      if (records[id].expires <= now) delete records[id];
    const result = apply(records, now);
    if (!result) return null;
    if (
      await bucket.put(key, JSON.stringify(records), {
        onlyIf: old ? { etagMatches: old.etag } : { etagDoesNotMatch: '*' },
      })
    )
      return result;
  }
  throw Error('Telegram state busy');
}

export {
  catalogKey,
  categories,
  headers,
  json,
  requireValid,
  shortText,
  digest,
  matches,
  readState,
  saveState,
  jpeg,
  createImage,
  batchPattern,
  validateBatch,
  imageKey,
  localDate,
  initialDocuments,
  ensureDocuments,
  updateList,
  changeRecords,
  archiveKey,
};
