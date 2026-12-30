import {
  analysisModel,
  analysisTimeoutMs,
  comparisonTimeoutMs,
  imageModel,
  imageQuality,
  outputCompression,
  outputFormat,
} from '../../config/models.js';
import { openai } from '../../integrations/openai.js';
import { compareShirts, personalStyle } from '../../prompts/personal-style.js';
import { garmentFile } from '../../services/garment-file.js';
import { asDataUrl, imageBytes } from '../../services/image-data.js';
import { StyleError } from '../../services/model-errors.js';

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

export function hebrew(value, max, field) {
  if (typeof value !== 'string')
    throw new StyleError('missing_text', 'חסר טקסט בשדה ' + field + '.');
  // Formatting marks and line wrapping are common in Hebrew. Strip these
  // before validating length and links. Allow punctuation such as חום/דבש.
  const text = value
    .normalize('NFC')
    .replace(/\p{Cf}/gu, '')
    .replace(/\s+/gu, ' ')
    .trim();
  if (!/[א-ת]/u.test(text))
    throw new StyleError(
      'language',
      'לא התקבל טקסט בעברית בשדה ' + field + '.',
    );
  if (
    /[\p{Cc}<>@]|www\.|https?:|:\/\/|\/\/|\b[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}\b/iu.test(
      text,
    )
  )
    throw new StyleError(
      'unsafe_text',
      'נמצא קישור או תו אסור בשדה ' + field + '.',
    );
  if (text.length > max)
    throw new StyleError(
      'length',
      'הטקסט בשדה ' + field + ' חורג מהמגבלה של ' + max + ' תווים.',
    );
  return text;
}

function parseStyle(result) {
  if (result?.status === 'incomplete')
    throw new StyleError('incomplete', 'שירות הבינה החזיר תשובה חלקית.');
  if (result?.status === 'failed' || result?.error)
    throw new StyleError('failed', 'שירות הבינה דיווח על כשל ביצירת האבחון.');
  const content = Array.isArray(result?.output)
    ? result.output
        .filter((x) => x?.type === 'message' && Array.isArray(x.content))
        .flatMap((x) => x.content)
    : [];
  if (content.some((x) => x?.type === 'refusal'))
    throw new StyleError('refusal', 'המודל סירב לנתח את התמונה.');
  const text = content.find((x) => x?.type === 'output_text')?.text;
  if (typeof text !== 'string' || !text.trim())
    throw new StyleError('empty', 'השירות לא החזיר טקסט לאבחון.');
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new StyleError('json', 'מבנה הנתונים של האבחון פגום.');
  }
  if (typeof data?.usable !== 'boolean')
    throw new StyleError('usable', 'חסרה תשובה לגבי התאמת התמונה לאבחון.');
  // Bound the complete report below Telegram's single-message limit,
  // leaving room for field labels, codes and a comparison failure notice.
  const summary = hebrew(data.summary, 620, 'סיכום האבחון');
  if (!data.usable) return { usable: false, summary };
  if (!Array.isArray(data.colors) || data.colors.length !== 5)
    throw new StyleError('colors_count', 'לא התקבלו חמישה גוונים.');
  if (
    !Array.isArray(data.styles) ||
    data.styles.length < 1 ||
    data.styles.length > 3
  )
    throw new StyleError('styles_count', 'נדרש סגנון לבוש אחד עד שלושה.');
  const describe = (x, field) => ({
    name: hebrew(x?.name, 56, 'שם ' + field),
    reason: hebrew(x?.reason, 300, 'הסבר עבור ' + field),
  });
  const seen = new Set();
  const colors = data.colors.map((x, i) => {
    const field = 'גוון ' + (i + 1);
    const hex = typeof x?.hex === 'string' ? x.hex.trim().toUpperCase() : '';
    if (!/^#[0-9A-F]{6}$/.test(hex))
      throw new StyleError('hex', 'קוד הצבע של ' + field + ' אינו תקין.');
    if (hex === '#FFFFFF')
      throw new StyleError(
        'white',
        'התקבל לבן במקום ' + field + '. לבן שמור להשוואה.',
      );
    if (seen.has(hex))
      throw new StyleError('duplicate', 'התקבל צבע כפול במקום ' + field + '.');
    seen.add(hex);
    return { ...describe(x, field), hex };
  });
  const styles = data.styles.map((x, i) => describe(x, 'סגנון ' + (i + 1)));
  return { usable: true, summary, colors, styles };
}

export async function analyzePortrait(env, portrait) {
  const result = await openai(
    env,
    'responses',
    {
      model: analysisModel,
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
    analysisTimeoutMs,
  );
  return parseStyle(result);
}

export async function renderComparison(env, portrait, colors) {
  const result = await openai(
    env,
    'images/edits',
    {
      model: imageModel,
      images: [{ image_url: asDataUrl(portrait) }],
      prompt: compareShirts(colors),
      size: '2304x768',
      quality: imageQuality,
      n: 1,
      output_format: outputFormat,
      output_compression: outputCompression,
    },
    comparisonTimeoutMs,
  );
  try {
    return garmentFile(imageBytes(result), { width: 2304, height: 768 });
  } catch {
    throw new StyleError(
      'panorama',
      'התמונה חסרה או שאינה תמונת השוואה תקינה בגודל 2304×768.',
    );
  }
}
