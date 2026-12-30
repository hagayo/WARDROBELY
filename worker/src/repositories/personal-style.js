import { createImage } from './state.js';
import { jpeg } from '../services/jpeg.js';
import { requireValid } from '../shared/http.js';

const key = 'internal/personal-style.json';
export const photoKey = (id) => 'internal/style/' + id + '.jpg';
export async function readStyle(bucket) {
  const entry = await bucket.get(key);
  return entry && { ...(await entry.json()), etag: entry.etag };
}

// Only this subset goes into future recommendations. Never include face
// observations, explanatory text, the comparison or a link to the report.
export async function styleHints(bucket) {
  const report = await readStyle(bucket);
  if (!report) return {};
  return {
    personalStyle: {
      colors: report.colors.map(({ name, hex }) => ({ name, hex })),
      styles: report.styles.map(({ name }) => name),
    },
  };
}

export async function saveStyle(bucket, prior, id, report, photo) {
  if (photo) await createImage(bucket, photoKey(id), await jpeg(photo), false);
  const saved = await bucket.put(
    key,
    JSON.stringify({
      id,
      summary: report.summary,
      colors: report.colors,
      styles: report.styles,
      hasPhoto: !!photo,
    }),
    {
      onlyIf: prior ? { etagMatches: prior.etag } : { etagDoesNotMatch: '*' },
      httpMetadata: { contentType: 'application/json' },
    },
  );
  // A failed conditional write is definitive. Never delete the new image
  // on an ambiguous storage timeout, the report may already point at it.
  if (!saved && photo) await bucket.delete(photoKey(id));
  requireValid(saved, 409);
  if (prior?.hasPhoto)
    await bucket
      .delete(photoKey(prior.id))
      .catch(() => console.warn('Style cleanup incomplete'));
}
