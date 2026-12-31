import { editImage } from './vision.js';
import { bodyPhoto } from '../config/media.js';
import { imageBytes } from './image-data.js';

export async function renderPortrait(env, references, prompt) {
  const result = await editImage(env, [bodyPhoto, ...references], prompt);
  return new File([imageBytes(result)], 'outfit.jpg', { type: 'image/jpeg' });
}
