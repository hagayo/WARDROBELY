import { hebrew, responseText } from '../../services/model-output.js';
import { analyzeImage, editImage, photo, record, user } from '../../services/vision.js';
import { comparisonTimeoutMs } from '../../config/models.js';
import { compareShirts, personalStyle } from '../../prompts/personal-style.js';
import { garmentFile } from '../../services/garment-file.js';
import { asDataUrl, imageBytes } from '../../services/image-data.js';
import { StyleError } from '../../services/model-errors.js';

const string = { type: 'string' };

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

function parseStyle(result) {
  if (result?.status === 'incomplete')
    throw new StyleError('incomplete', 'שירות הבינה החזיר תשובה חלקית.');
  if (result?.status === 'failed' || result?.error)
    throw new StyleError('failed', 'שירות הבינה דיווח על כשל ביצירת האבחון.');
  const text = responseText(result, 'המודל סירב לנתח את התמונה.', true);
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
  const input = [user([photo(asDataUrl(portrait))])];
  const result = await analyzeImage(env, 'personal_style', personalStyle, input, schema);
  return parseStyle(result);
}

export async function renderComparison(env, portrait, colors) {
  const result = await editImage(
    env, [asDataUrl(portrait)], compareShirts(colors), '2304x768', comparisonTimeoutMs,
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
