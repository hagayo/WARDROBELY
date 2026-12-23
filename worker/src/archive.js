import {
  json,
  requireValid,
  shortText,
  digest,
  readState,
  saveState,
  jpeg,
  createImage,
  batchPattern,
  validateBatch,
  imageKey,
  localDate,
  updateList,
  archiveKey,
} from './core.js';
import { botReady } from './telegram.js';
import { deliver } from './delivery.js';

async function publish(form, env, allowedBatch, inspirationId) {
  const bucket = env.WARDROBE_BUCKET;
  const batch = allowedBatch ?? form.get('batch');
  const date = validateBatch(batch);
  // Explicit admin numbers are reserved for historical imports.
  requireValid(
    allowedBatch
      ? !form.has('batch') || form.get('batch') === batch
      : date < localDate(),
    403,
  );
  const labels = form.getAll('label'),
    files = form.getAll('image');
  requireValid(
    files.length >= 1 &&
      files.length <= 3 &&
      files.length === labels.length &&
      labels.every(shortText),
  );
  const images = await Promise.all(files.map(jpeg));
  const hashes = images.map((x) => x.hash);
  requireValid(new Set(hashes).size === files.length);
  const entry = {
    date,
    batch,
    format: 'jpg',
    ...(inspirationId ? { source: 'inspiration_closet', inspirationId } : {}),
    outfits: files.map((_, i) => i + 1),
    labels,
    hashes,
  };
  const state = await readState(bucket, archiveKey);
  const existing = state.value.find((x) => x.batch === batch);
  if (existing) {
    requireValid(
      JSON.stringify(existing) === JSON.stringify(entry),
      409,
      'Batch already used',
    );
    return json(existing);
  }
  // Reserve the entire batch before any uploads. Only an identical retry may resume it.
  const reservation = 'internal/' + batch + '.json';
  const signature = await digest(
    new TextEncoder().encode(JSON.stringify(entry)),
  );
  const claimed = await bucket.put(reservation, signature, {
    onlyIf: { etagDoesNotMatch: '*' },
  });
  if (!claimed)
    requireValid(
      (await (await bucket.get(reservation))?.text()) === signature,
      409,
      'Batch reserved',
    );
  for (const [i, image] of images.entries())
    await createImage(bucket, imageKey(batch, i + 1), image);
  state.value.push(entry);
  state.value.sort((a, b) => b.batch.localeCompare(a.batch));
  // One conditional write makes all images visible. today.json reads the same state.
  await saveState(bucket, archiveKey, state);
  // Only the winning index write can send. A Telegram failure must not
  // undo publication or invite a second paid generation.
  let delivery = 'disabled';
  if (allowedBatch && botReady(env)) {
    try {
      const sent = await deliver(env, [entry]);
      delivery = sent + '/' + entry.outfits.length;
      if (sent !== entry.outfits.length)
        console.warn('Partial Telegram delivery', batch, sent);
    } catch {
      delivery = 'failed';
      console.warn('Telegram delivery failed', batch);
    }
  }
  if (allowedBatch) {
    try {
      await expireLooks(bucket, localDate());
    } catch {
      console.warn('Archive pruning incomplete', batch);
    }
  }
  const published = json(entry, 201);
  if (allowedBatch) published.headers.set('X-Telegram-Delivery', delivery);
  return published;
}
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
function monthsBefore(date, n) {
  const d = new Date(date + 'T00:00:00Z'),
    day = d.getUTCDate();
  d.setUTCMonth(d.getUTCMonth() - n + 1, 0);
  d.setUTCDate(Math.min(day, d.getUTCDate()));
  return d.toISOString().slice(0, 10);
}
// Calendar boundaries, triggered only after a successful publication.
// Remove references before deleting R2 objects. Keep ratings and preferences.
async function expireLooks(bucket, date) {
  const recent = monthsBefore(date, 3),
    oldest = monthsBefore(date, 18);
  const state = await readState(bucket, archiveKey);
  if (!state.value.some((row) => row.date < recent)) return;
  const { value: chosen } = await readState(bucket, 'selections.json');
  requireValid(
    Array.isArray(chosen) &&
      chosen.every(
        (x) =>
          x &&
          batchPattern.test(x.batch) &&
          x.date === x.batch.slice(0, 10) &&
          Number.isInteger(x.outfit),
      ),
  );
  const remove = [],
    keep = [];
  for (const entry of state.value) {
    if (entry.date >= recent) {
      keep.push(entry);
      continue;
    }
    requireValid(
      validateBatch(entry.batch) === entry.date && entry.format === 'jpg',
    );
    const selected = chosen.find((x) => x.batch === entry.batch);
    const i =
      entry.date < oldest ? -1 : entry.outfits.indexOf(selected?.outfit);
    entry.outfits.forEach((n, j) => {
      if (i !== j) remove.push(imageKey(entry.batch, n));
    });
    if (i !== -1) {
      for (const name of ['outfits', 'labels', 'hashes'])
        if (entry[name]) entry[name] = [entry[name][i]];
      keep.push(entry);
    }
  }
  if (!remove.length) return;
  state.value = keep;
  await saveState(bucket, archiveKey, state);
  for (let i = 0; i < remove.length; i += 1000)
    await bucket.delete(remove.slice(i, i + 1000));
  if (chosen.some((x) => x.date < oldest))
    await updateList(bucket, 'selections.json', (rows) =>
      rows.filter((x) => x.date >= oldest),
    );
}

export { publish, batchAction };
