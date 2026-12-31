import { media } from '../config/media.js';
import {
  analysisModel, analysisTimeoutMs, imageModel, imageTimeoutMs,
  imageQuality, outputFormat, outputCompression,
} from '../config/models.js';
import { openai } from '../integrations/openai.js';

export const photo = (image_url, detail = 'high') => ({
  type: 'input_image', image_url, detail,
});
export const data = value => ({ type: 'input_text', text: JSON.stringify(value) });
export const user = content => ({ role: 'user', content });
export const record = properties => ({
  type: 'object', properties, additionalProperties: false, required: Object.keys(properties),
});

// Keep metadata adjacent to its image. Only the purchase flow tags wardrobe items.
export function wardrobe(items, role) {
  return items.flatMap(({ id, category, description, shorts, image }) => [
    data({ role, id, category, description, shorts }),
    photo(media + image, 'low'),
  ]);
}

export function analyzeImage(env, name, instructions, input, schema) {
  return openai(env, 'responses', {
    model: analysisModel,
    instructions,
    input,
    text: { format: { type: 'json_schema', name, strict: true, schema } },
  }, analysisTimeoutMs);
}

// Style and critique inspect all messages for refusals and provide specific diagnostics.
export function firstAnswer(result) {
  const message = result.output.find(part => part.type === 'message');
  return JSON.parse(message.content.find(part => part.type === 'output_text').text);
}

export function editImage(env, urls, prompt, size = '1024x1536', timeout = imageTimeoutMs) {
  return openai(env, 'images/edits', {
    model: imageModel,
    images: urls.map(image_url => ({ image_url })),
    prompt,
    size,
    quality: imageQuality,
    output_format: outputFormat,
    output_compression: outputCompression,
    n: 1,
  }, timeout);
}
