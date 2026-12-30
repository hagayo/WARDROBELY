import { reviewLimit as limit } from '../config/limits.js';
import { catalogKey } from '../domain/wardrobe.js';
import { indexKey, readReviews, reviewKind } from './review-index.js';
import { createImage, readState } from './state.js';
import { jpeg } from '../services/jpeg.js';
import { json, requireValid } from '../shared/http.js';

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

export { pathFor, describeReview, storeFitting };
