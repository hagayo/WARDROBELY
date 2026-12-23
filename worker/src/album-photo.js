import { albumMarks } from './album-marks.js';

// Number only the outgoing copy. Telegram clients can change the grid layout
// and hide captions, so position, attachment, caption and heart share one index.
export async function numberedPhoto(images, file, position) {
  const icon = albumMarks[position];
  if (!icon || !images) throw Error('No album marker');
  const source = new Blob([await file.arrayBuffer()], { type: 'image/jpeg' });
  const { width, height } = await images.info(source.stream());
  const side = Math.min(width, height);
  if (!Number.isFinite(side) || side < 32)
    throw Error('Invalid photo dimensions');
  const size = Math.round(side * 0.16);
  const inset = Math.round(side * 0.05);
  const bytes = Uint8Array.from(atob(icon), (c) => c.charCodeAt(0));
  const number = images
    .input(new Blob([bytes], { type: 'image/png' }).stream())
    .transform({ width: size, height: size, fit: 'contain' });
  const output = await images
    .input(source.stream())
    .draw(number, { left: inset, top: inset })
    .output({ format: 'image/jpeg', quality: 90 });
  const response = output.response();
  if (!response.ok) throw Error('Album rendering failed');
  const photo = await response.blob();
  if (photo.type !== 'image/jpeg' || photo.size <= 10)
    throw Error('Invalid album photo');
  return photo;
}
