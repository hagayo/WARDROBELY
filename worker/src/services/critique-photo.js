import { garmentFile } from './garment-file.js';
import { StyleError } from './model-errors.js';

// A solid white 4:3 PNG. Only the left panel is model output.
// Keep the entire camera frame on the right, including portrait phone photos.
const white =
  'iVBORw0KGgoAAAANSUhEUgAAAAQAAAADCAIAAAA7ljmRAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAADklEQVQImWP4jwQYcHIAu4cj3WS55GoAAAAASUVORK5CYII=';
export async function compareSelfie(images, original, edited) {
  try {
    const canvas = new Blob(
      [Uint8Array.from(atob(white), (c) => c.charCodeAt(0))],
      { type: 'image/png' },
    );
    const size = { width: 1024, height: 1536 };
    const before = images
      .input(original.stream())
      .transform({ ...size, fit: 'contain' })
      .transform({ ...size, fit: 'pad', background: '#ffffff' });
    const after = images.input(edited.stream());
    const output = await images
      .input(canvas.stream())
      .transform({ width: 2048, height: 1536, fit: 'cover' })
      .draw(after, { left: 0, top: 0 })
      .draw(before, { left: 1024, top: 0 })
      .output({ format: 'image/jpeg', quality: 90 });
    const response = output.response();
    if (!response.ok) throw Error();
    return garmentFile(new Uint8Array(await response.arrayBuffer()), {
      width: 2048,
      height: 1536,
    });
  } catch {
    throw new StyleError('composition', 'חיבור הסלפי וההדמיה לתמונה אחת נכשל.');
  }
}
