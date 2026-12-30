import { reviewLimit as limit } from '../config/limits.js';
import { catalogKey } from '../domain/wardrobe.js';
import { describeReview } from '../repositories/purchases.js';
import { indexKey, readReviews } from '../repositories/review-index.js';
import { readState } from '../repositories/state.js';
import { headers, json, requireValid } from '../shared/http.js';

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
