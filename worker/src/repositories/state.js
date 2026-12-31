import { requireValid } from '../shared/http.js';

async function readState(bucket, key) {
  const object = await bucket.get(key);
  requireValid(object, 503, 'Missing state');
  return { value: await object.json(), etag: object.etag };
}
// A missing etag creates a new document. Never overwrite a concurrent writer.
export function writeJson(bucket, key, value, etag, withContentType = true) {
  return bucket.put(key, JSON.stringify(value), {
    onlyIf: etag ? { etagMatches: etag } : { etagDoesNotMatch: '*' },
    ...(withContentType && { httpMetadata: { contentType: 'application/json' } }),
  });
}

// Replay only the state transition on a conflict. A result without a value is read-only.
// Never place delivery, generation or other external side effects in the transition.
export async function updateLedger(bucket, key, change, busy = () => Error('Busy'), attempts = 6) {
  for (let attempt = 0; attempt < attempts; attempt++) {
    const previous = await bucket.get(key);
    const { value, result } = await change(previous ? await previous.json() : undefined);
    if (value === undefined || await writeJson(bucket, key, value, previous?.etag, false))
      return result;
  }
  throw busy();
}

async function saveState(bucket, key, state) {
  const saved = await writeJson(bucket, key, state.value, state.etag);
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
        await writeJson(bucket, key, value);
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
  return updateLedger(bucket, key, (records = {}) => {
    const now = Date.now();
    for (const id of Object.keys(records))
      if (records[id].expires <= now) delete records[id];
    const result = apply(records, now);
    return result ? { value: records, result } : { result: null };
  }, () => Error('Telegram state busy'));
}

export { readState, saveState, createImage, initialDocuments, ensureDocuments, updateList, changeRecords };
