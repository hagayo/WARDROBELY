import { bodyPhoto } from '../config/media.js';
import {
  imageModel,
  imageQuality,
  imageTimeoutMs,
  outputCompression,
  outputFormat,
} from '../config/models.js';
import { openai } from '../integrations/openai.js';
import { imageBytes } from './image-data.js';

export async function renderPortrait(env, references, prompt) {
  const result = await openai(
    env,
    'images/edits',
    {
      model: imageModel,
      size: '1024x1536',
      quality: imageQuality,
      output_format: outputFormat,
      output_compression: outputCompression,
      n: 1,
      images: [bodyPhoto, ...references].map((image_url) => ({ image_url })),
      prompt,
    },
    imageTimeoutMs,
  );
  return new File([imageBytes(result)], 'outfit.jpg', { type: 'image/jpeg' });
}
