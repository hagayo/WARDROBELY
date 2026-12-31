import { StyleError } from './model-errors.js';

// A refusal in any message takes precedence over an earlier text fragment.
export function responseText(result, refusal, arraysOnly = false) {
  const messages = Array.isArray(result?.output) ? result.output : [];
  const parts = messages
    .filter(m => m?.type === 'message' && (!arraysOnly || Array.isArray(m.content)))
    .flatMap(m => m.content || []);
  if (parts.some(part => part?.type === 'refusal')) throw new StyleError('refusal', refusal);
  return parts.find(part => part?.type === 'output_text')?.text;
}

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
