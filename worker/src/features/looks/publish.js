import { archiveKey, imageKey, validateBatch } from '../../domain/wardrobe.js';
import { expireLooks } from '../../repositories/retention.js';
import { createImage, readState, saveState } from '../../repositories/state.js';
import { jpeg } from '../../services/jpeg.js';
import { json, requireValid } from '../../shared/http.js';
import { digest, localDate, shortText } from '../../shared/values.js';

async function publishLooks(form, env, allowedBatch, inspirationId, deliveryChannel) {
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
  if (allowedBatch && deliveryChannel.ready(env)) {
    try {
      const sent = await deliveryChannel.send(env, [entry]);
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

export { publishLooks };
