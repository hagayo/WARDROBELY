import { requireValid } from '../shared/http.js';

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

export { readState, saveState, createImage, initialDocuments, ensureDocuments, updateList, changeRecords };
