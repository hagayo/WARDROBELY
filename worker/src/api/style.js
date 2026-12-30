import { photoKey, readStyle } from '../repositories/personal-style.js';
import { headers, json, requireValid } from '../shared/http.js';

export async function publicStyle(bucket, image, version) {
  const report = await readStyle(bucket);
  requireValid(report && (!version || version === report.etag), 404);
  const { summary, colors, styles, hasPhoto } = report;
  if (!image) return json({
    summary, hasPhoto, version: report.etag,
    colors: colors.map(({ name, hex, reason }) => ({ name, hex, reason })),
    styles: styles.map(({ name, reason }) => ({ name, reason })),
  });
  requireValid(hasPhoto, 404);
  const photo = await bucket.get(photoKey(report.id));
  requireValid(photo, 404);
  return new Response(photo.body, {
    headers: { ...headers, 'Content-Type': 'image/jpeg' },
  });
}
