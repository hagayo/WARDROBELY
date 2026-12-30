import { itemBytes } from '../config/limits.js';
import { json, requireValid } from '../shared/http.js';

// Only call this for individual garments. Whole outfits and try-ons keep their
// backgrounds. Keep the input private until the processed JPEG passes validation.
export async function cleanItemPhoto(images, file) {
  requireValid(file instanceof File && file.type === 'image/jpeg', 415);
  requireValid(file.size > 10 && file.size <= itemBytes, 413);
  requireValid(images?.input, 503, 'Missing WARDROBE_IMAGES binding');
  try {
    const result = await images
      .input(file.stream())
      .transform({ segment: 'foreground' })
      .transform({ background: '#ffffff' })
      .output({ format: 'image/jpeg', quality: 90, background: '#ffffff' });
    const response = result.response();
    if (
      !response.ok ||
      response.headers.get('Content-Type')?.split(';')[0] !== 'image/jpeg'
    )
      throw Error('Unexpected cutout response');
    const photo = await response.blob();
    if (photo.size <= 10) throw Error('Empty cutout');
    const start = new Uint8Array(await photo.slice(0, 3).arrayBuffer());
    const end = new Uint8Array(await photo.slice(-2).arrayBuffer());
    if (
      start[0] !== 255 ||
      start[1] !== 216 ||
      start[2] !== 255 ||
      end[0] !== 255 ||
      end[1] !== 217
    )
      throw Error('Incomplete JPEG');
    return new File([photo], 'item.jpg', { type: 'image/jpeg' });
  } catch {
    throw json({ error: 'Background removal failed' }, 502);
  }
}
