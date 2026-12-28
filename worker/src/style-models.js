import { requireValid } from './core.js';
import { openai, imageBytes, asDataUrl } from './models.js';
import { garmentFile } from './telegram.js';
import { personalStyle, compareShirts } from './prompts/personal-style.js';

const string = { type: 'string' };
const record = (properties) => ({
  type: 'object',
  properties,
  additionalProperties: false,
  required: Object.keys(properties),
});
const description = { name: string, reason: string };
const schema = record({
  usable: { type: 'boolean' },
  summary: string,
  colors: {
    type: 'array',
    maxItems: 5,
    items: record({
      ...description,
      hex: { type: 'string', pattern: '^#[0-9A-Fa-f]{6}$' },
    }),
  },
  styles: { type: 'array', maxItems: 3, items: record(description) },
});

function hebrew(value, max) {
  requireValid(typeof value === 'string' && value.length <= max);
  value = value.replace(/[\r\n\t ]+/g, ' ').trim();
  requireValid(
    /[א-ת]/u.test(value) && !/[\p{Cc}\p{Cf}<>@/]|www\.|https?:/iu.test(value),
  );
  return value;
}

export async function analyzePortrait(env, portrait) {
  const result = await openai(
    env,
    'responses',
    {
      model: 'gpt-5.4-mini',
      instructions: personalStyle,
      input: [
        {
          role: 'user',
          content: [
            {
              type: 'input_image',
              image_url: asDataUrl(portrait),
              detail: 'high',
            },
          ],
        },
      ],
      text: {
        format: {
          type: 'json_schema',
          name: 'personal_style',
          strict: true,
          schema,
        },
      },
    },
    45000,
  );
  const message = result.output.find((x) => x.type === 'message');
  const data = JSON.parse(
    message.content.find((x) => x.type === 'output_text').text,
  );
  const summary = hebrew(data.summary, 450);
  if (data.usable === false) return { usable: false, summary };
  requireValid(
    data.usable === true &&
      Array.isArray(data.colors) &&
      data.colors.length === 5 &&
      Array.isArray(data.styles) &&
      data.styles.length >= 1 &&
      data.styles.length <= 3,
  );
  const describe = (x) => ({
    name: hebrew(x.name, 48),
    reason: hebrew(x.reason, 210),
  });
  const seen = new Set(['#FFFFFF']);
  const colors = data.colors.map((x) => {
    requireValid(typeof x.hex === 'string' && /^#[0-9a-f]{6}$/i.test(x.hex));
    const hex = x.hex.toUpperCase();
    requireValid(!seen.has(hex));
    seen.add(hex);
    return { ...describe(x), hex };
  });
  return { usable: true, summary, colors, styles: data.styles.map(describe) };
}

export async function renderComparison(env, portrait, colors) {
  const result = await openai(
    env,
    'images/edits',
    {
      model: 'gpt-image-2.5-flare',
      images: [{ image_url: asDataUrl(portrait) }],
      prompt: compareShirts(colors),
      size: '2304x768',
      quality: 'medium',
      n: 1,
      output_format: 'jpeg',
      output_compression: 90,
    },
    180000,
  );
  return garmentFile(imageBytes(result), { width: 2304, height: 768 });
}
