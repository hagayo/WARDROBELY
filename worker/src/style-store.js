import { requireValid, json, headers, jpeg, createImage } from './core.js';
import { permittedTicket } from './grants.js';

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

export async function privateStyle(env, auth, image) {
  const ticket = await permittedTicket(
    auth,
    env.LOOK_PUBLISH_TOKEN,
    /^style-[a-f0-9]{24}$/,
  );
  requireValid(ticket, 401);
  const bucket = env.WARDROBE_BUCKET;
  const report = await readStyle(bucket);
  requireValid(report && ticket.scope === 'style-' + report.id, 404);
  const { summary, colors, styles, hasPhoto } = report;
  if (!image) return json({ summary, colors, styles, hasPhoto });
  requireValid(hasPhoto, 404);
  const photo = await bucket.get(photoKey(report.id));
  requireValid(photo, 404);
  return new Response(photo.body, {
    headers: { ...headers, 'Content-Type': 'image/jpeg' },
  });
}
