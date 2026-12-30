import { button, site } from './menu.js';
import { media } from '../config/media.js';
import { approved, canSelect, pending } from '../features/selfies/selection.js';

const go = (id, revision, action, label) =>
  button(label, 'sf:' + id + ':' + revision + ':' + action);
const selfieCloset = { text: 'לארון שלי', url: site + '?view=items' };
const message = (text, rows = []) => ({
  text,
  reply_markup: { inline_keyboard: rows },
});

export function selfieOffer(id) {
  return message(
    'הזיהוי ישלח את הסלפי לבינה של OpenAI להשוואה עם הארון וינצל בקשה אחת מהמכסה. הסלפי לא יפורסם. יצירת תמונות תדרוש אישור נפרד.',
    [[go(id, 0, 'scan', 'זיהוי בתשלום'), go(id, 0, 'cancel', 'ביטול')]],
  );
}

function menu(id, row, notice = '') {
  const pick = (op, text) => go(id, row.revision, op, text);
  const lines = [],
    buttons = [];
  for (const [i, p] of row.pieces.entries()) {
    if (canSelect(p)) {
      const prefix = p.preview ? 'מוכן' : p.match ? 'דומה לפריט בארון' : 'חדש';
      buttons.push([
        pick(
          't' + i,
          (p.selected ? '✅ ' : '▫️ ') +
            (i + 1) +
            '. ' +
            p.description +
            ' · ' +
            prefix,
        ),
        ...(p.match && !p.preview
          ? [{ text: 'להשוואה', url: media + p.matchImage }]
          : []),
      ]);
    } else {
      const reason = p.saved
        ? 'נשמר'
        : p.failed
          ? 'החילוץ נכשל'
          : p.status === 'existing'
            ? 'כבר בארון'
            : 'לא ברור מספיק';
      lines.push(p.description + ' · ' + reason);
    }
  }
  const batch = pending(row),
    ready = approved(row);
  if (batch.length)
    buttons.push([
      pick('render', 'יצירת תמונות בתשלום (' + batch.length + ')'),
    ]);
  if (ready.length)
    buttons.push([pick('save', 'פרסום בארון (' + ready.length + ')')]);
  if (buttons.length) buttons.push([pick('cancel', 'ביטול')]);
  else buttons.push([selfieCloset]);
  const hint = ready.length
    ? 'בדוק את התמונות והתיאורים. הסר סימון מתמונה שגויה או כזו שרואים בה אדם. הפריטים שתאשר יופיעו באתר הציבורי.'
    : row.pieces.some(canSelect)
      ? 'לחץ על פריט כדי לשנות את הבחירה.'
      : '';
  if (batch.length)
    lines.push(
      'בקשה אחת מהמכסה לכל תמונה. כעת ייווצרו תמונות לפריטים ' +
        batch.map((p) => row.pieces.indexOf(p) + 1).join(', ') +
        '.',
    );
  if (ready.length && batch.length)
    lines.push('פרסום יסיים את התהליך וישמור רק תמונות מוכנות ומסומנות.');
  return message([notice, hint, ...lines].filter(Boolean).join('\n'), buttons);
}

export { message, menu, selfieCloset };
