import { archiveKey, imageKey, validateBatch } from '../domain/wardrobe.js';
import { readState, saveState } from '../repositories/state.js';
import { json, requireValid } from '../shared/http.js';
import { shortText } from '../shared/values.js';

async function batchAction(request, bucket, batch) {
  validateBatch(batch);
  const state = await readState(bucket, archiveKey);
  const entry = state.value.find((x) => x.batch === batch);
  requireValid(entry, 404);
  if (request.method === 'PATCH') {
    const { labels } = await request.json();
    requireValid(
      Array.isArray(labels) &&
        labels.length === entry.outfits.length &&
        labels.every(shortText),
    );
    entry.labels = labels;
    await saveState(bucket, archiveKey, state);
    return json(entry);
  }
  const reservation = 'internal/' + batch + '.json';
  // Legacy batches predate reservations. Keep a tombstone so IDs are never reused.
  await bucket.put(reservation, 'deleted', {
    onlyIf: { etagDoesNotMatch: '*' },
  });
  state.value = state.value.filter((x) => x !== entry);
  await saveState(bucket, archiveKey, state);
  await bucket.put(reservation, 'deleted');
  await bucket.delete(entry.outfits.map((n) => imageKey(batch, n)));
  return json({ removed: batch });
}

export { batchAction };
