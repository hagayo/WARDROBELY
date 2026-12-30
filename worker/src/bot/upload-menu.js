import { occasionOffer } from './critique-menu.js';
import { button } from './menu.js';
import { selfieOffer } from './selfie-menu.js';
import { styleOffer } from './style.js';
import { garmentNames } from '../repositories/review-index.js';

function uploadMenu(id, mode) {
  const pick = (kind, label) =>
    button(label || garmentNames[kind], 'add:' + id + ':' + kind);
  const cancel = pick('cancel', 'ביטול');
  const back = [pick('back', 'חזרה'), cancel];
  if (mode === 'critique') return occasionOffer(id);
  if (mode === 'style') return styleOffer(id);
  if (mode === 'selfie') return selfieOffer(id);
  if (mode === 'shop')
    return {
      text: 'שמירה מפרסמת את התמונה ב״בגדים שאהבתי״ באתר הציבורי. ״כדאי לי?״ כולל המלצה והדמיה בתשלום.',
      reply_markup: {
        inline_keyboard: [[pick('save', 'שמירה'), pick('check', 'כדאי לי?')]],
      },
    };
  if (mode === 'mine' || mode === 'item')
    return {
      text: 'בחר קטגוריה לפרסום באתר. הרקע ינוקה אוטומטית בצילום של פריט בודד.',
      reply_markup: {
        inline_keyboard: [
          [pick('shirts'), pick('sweaters')],
          [pick('pants'), pick('shorts')],
          [pick('coats'), pick('shoes')],
          mode === 'item'
            ? [pick('accessories')]
            : [pick('accessories'), pick('look', 'הוספת לוק')],
          mode === 'item' ? [cancel] : back,
        ],
      },
    };
  if (mode === 'inspire')
    return {
      text: 'היצירה בתשלום. תמונת ההשראה והתוצאות יפורסמו באתר הציבורי.',
      reply_markup: {
        inline_keyboard: [
          [pick('exact', 'אני בלוק המקורי')],
          [pick('similar', 'אני בלוק דומה מהארון שלי')],
          [pick('both', '🔄 צור את שתי הגרסאות')],
          back,
        ],
      },
    };
  return {
    text: 'מה תרצה לעשות עם התמונה?',
    reply_markup: {
      inline_keyboard: [
        [pick('mine', 'תמונה שלי'), pick('inspire', 'תמונת השראה')],
        [pick('shop', 'כדאי לקנות?')],
        [cancel],
      ],
    },
  };
}

export { uploadMenu };
