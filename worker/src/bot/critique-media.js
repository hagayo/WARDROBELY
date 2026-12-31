import { critiqueActionButton, lifetime } from './critique-menu.js';
import { uploadLedger } from './state.js';
import { downloadGarment, sendMedia } from '../integrations/telegram.js';
import { StyleError } from '../services/model-errors.js';

async function sendComparison(env, image, swap) {
  const caption = 'מימין הלוק המקורי, משמאל ההדמיה עם ' + swap.replacement;
  try {
    await sendMedia(env, image, 'comparison.jpg', caption);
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
