import {
  imageModel,
  imageQuality,
  imageTimeoutMs,
  outputCompression,
  outputFormat,
} from '../config/models.js';
import { openai } from '../integrations/openai.js';
import { isolateClothes } from '../prompts/selfies.js';
import { garmentFile } from './garment-file.js';
import { imageBytes } from './image-data.js';

export async function isolate(env, sourceUrl, piece) {
  const result = await openai(
    env,
    'images/edits',
    {
      model: imageModel,
      images: [{ image_url: sourceUrl }],
      size: ['pants', 'coats'].includes(piece.category)
        ? '1024x1536'
        : '1024x1024',
      quality: imageQuality,
      output_format: outputFormat,
      output_compression: outputCompression,
      n: 1,
      prompt: isolateClothes(piece),
    },
    imageTimeoutMs,
  );
  // Reuse the upload parser and strip metadata before private review.
  return garmentFile(imageBytes(result));
}
