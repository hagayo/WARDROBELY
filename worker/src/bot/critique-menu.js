import { button } from './menu.js';

const lifetime = 10 * 60000;
const critiqueActionButton = (id, op, label) => button(label, 'fit:' + id + ':' + op);
const cancel = (id) => critiqueActionButton(id, 'cancel', 'ביטול');
const paid = (id) => critiqueActionButton(id, 'review', 'ביקורת בתשלום');

export const occasionOffer = (id) => ({
  text: 'לאיזה אירוע הלוק מיועד? כתוב בקצרה או דלג.',
  reply_markup: {
    inline_keyboard: [[critiqueActionButton(id, 'skip', 'דלג על האירוע'), cancel(id)]],
  },
});
const consent = (id, occasion) => ({
  text:
    (occasion ? 'האירוע שבחרת הוא ' + occasion + '.\n' : '') +
    'הביקורת תשתמש בבקשה אחת בתשלום. הסלפי, פרטי האירוע והגוונים והסגנונות מהאבחון אם קיים יישלחו ל־OpenAI. התמונה לא תפורסם באתר.',
  reply_markup: { inline_keyboard: [[paid(id), cancel(id)]] },
});

export { critiqueActionButton, lifetime, consent };
