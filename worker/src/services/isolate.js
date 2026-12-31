import { jpeg } from './jpeg.js';
import { requireValid } from '../shared/http.js';
import { editImage } from './vision.js';
import { isolateClothes } from '../prompts/selfies.js';
import { garmentFile } from './garment-file.js';
import { imageBytes } from './image-data.js';

export async function isolate(env, sourceUrl, piece, originalHash) {
  const size = ['pants', 'coats'].includes(piece.category) ? '1024x1536' : '1024x1024';
  const result = await editImage(env, [sourceUrl], isolateClothes(piece), size);
  // Reuse the upload parser and strip metadata before private review.
  const file = garmentFile(imageBytes(result));
  const { hash } = await jpeg(file);
  requireValid(hash !== originalHash);
  return { file, hash };
}
