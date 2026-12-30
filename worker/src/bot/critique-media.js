import { telegramPhotoMaxBytes } from '../config/limits.js';
import { critiqueActionButton, lifetime } from './critique-menu.js';
import { uploadLedger } from './state.js';
import { downloadGarment, telegram } from '../integrations/telegram.js';
import { StyleError } from '../services/model-errors.js';

async function sendComparison(env, image, swap) {
  const form = new FormData();
  form.set('chat_id', env.TELEGRAM_CHAT_ID);
  const document = image.size > telegramPhotoMaxBytes;
  form.set(document ? 'document' : 'photo', image, 'comparison.jpg');
  form.set(
    'caption',
    'מימין הלוק המקורי, משמאל ההדמיה עם ' + swap.replacement,
  );
  try {
    await telegram(env, document ? 'sendDocument' : 'sendPhoto', form);
  } catch {
    throw new StyleError('delivery', 'שליחת תמונת ההשוואה לטלגרם לא אושרה.');
  }
}

export const critiqueChannel = {
  downloadGarment,
  uploadLedger,
  lifetime,
  sendComparison,
  upgradeButton: (id) => ({
      inline_keyboard: [[critiqueActionButton(id, 'upgrade', '✨ המלצה לשדרוג הלוק')]],
    }),
};
