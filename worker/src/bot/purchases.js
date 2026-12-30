import { ticketLifetime, monthlyRequestLimit } from '../config/limits.js';
import { signTicket } from '../services/grants.js';
import { button, site } from './menu.js';
import { say } from './messages.js';
import { purchaseCaption } from '../features/purchases/advice.js';
import { buyReview, repairPurchase } from '../features/purchases/checkout.js';
import { reviewGarment } from '../features/purchases/fitting.js';
import { downloadGarment, sendJpeg, telegram } from '../integrations/telegram.js';
import { selectReview } from '../repositories/purchases.js';
import { garmentNames } from '../repositories/review-index.js';

export async function gallery(env) {
  // Short-lived, review-only link for the verified private chat. Never use a long-lived key in a URL.
  let url = site + '?view=liked';
  if (env.LOOK_PUBLISH_TOKEN?.length >= 32) {
    const grant = await signTicket(
      'reviews.' + (Date.now() + ticketLifetime),
      env.LOOK_PUBLISH_TOKEN,
    );
    url += '#reviews=' + encodeURIComponent(grant);
  }
  return { text: 'בגדים שאהבתי', url };
}
export async function openReviews(env) {
  return say(env, 'הקישור האישי מאפשר עריכה למשך 10 דקות. שמור אותו לעצמך.', {
    inline_keyboard: [[await gallery(env)]],
  });
}
function markup(entry) {
  return {
    inline_keyboard: [
      [
        button(
          entry.liked ? '✓ אהבתי' : '❤️ אהבתי',
          'heart:' + entry.id + ':' + (entry.liked ? '0' : '1'),
        ),
        entry.itemId
          ? button('✓ קניתי', 'bought:' + entry.id)
          : button('🛍️ קניתי', 'buy:' + entry.id),
      ],
    ],
  };
}
export async function reviewHeart(env, u, id, liked, ack) {
  let entry;
  try {
    entry = await selectReview(env.WARDROBE_BUCKET, id, liked);
  } catch (e) {
    return ack(e.status === 404 ? 'הבדיקה כבר לא בגלריה' : 'השמירה נכשלה');
  }
  await ack(liked ? 'נשמר ♥' : 'הלב הוסר');
  return refreshReview(env, u, entry);
}
async function refreshReview(env, u, entry) {
  await telegram(env, 'editMessageReplyMarkup', {
    chat_id: env.TELEGRAM_CHAT_ID,
    message_id: Number(u.messageId),
    reply_markup: markup(entry),
  }).catch(() => {});
}
function extractionError(error) {
  if (error.status === 429) return 'מכסת הבקשות החודשית נוצלה.';
  if (error.status === 424) return 'חילוץ הבגד נכשל. הארון לא השתנה.';
  if (error.status === 409) return 'הבקשה בטיפול או שהארון השתנה.';
}

export async function repairGarment(env, u, id, confirmed, ack) {
  await ack(confirmed ? 'מחלץ את הבגד…' : 'הקנייה כבר נרשמה');
  try {
    const status = await repairPurchase(env, id, confirmed);
    if (status === 'confirm')
      return say(env, 'בתמונת הפריט בארון מופיע אדם? אפשר להחליף אותה בתמונת הבגד בלבד.', {
        inline_keyboard: [[button('כן, חלץ את הבגד בתשלום', 'isolate:' + id)]],
      });
    if (confirmed) {
      await telegram(env, 'editMessageText', {
        chat_id: env.TELEGRAM_CHAT_ID, message_id: Number(u.messageId),
        text: 'תמונת הבגד עודכנה בארון.', reply_markup: { inline_keyboard: [] },
      }).catch(() => say(env, 'תמונת הבגד עודכנה בארון.'));
    }
  } catch (error) {
    return say(env, extractionError(error) || (error.status === 404
      ? 'הפריט כבר לא זמין בארון.' : 'עדכון התמונה לא אושר. בדוק את הארון.'));
  }
}

export async function purchaseGarment(env, u, id, kind, ack) {
  await ack('מוסיף לארון…');
  let entry;
  try {
    entry = await buyReview(env, id, kind);
  } catch (error) {
    const issue = extractionError(error);
    if (issue) return say(env, issue);
    if (error.status === 422) {
      const buttons = Object.entries(garmentNames).map(([type, label]) =>
        button(label, 'buy:' + id + ':' + type),
      );
      return say(env, 'מה סוג הפריט?', {
        inline_keyboard: [
          buttons.slice(0, 2),
          buttons.slice(2, 4),
          buttons.slice(4, 6),
          buttons.slice(6),
        ],
      });
    }
    if (error.status === 404) return say(env, 'צילום הבגד כבר לא זמין בגלריה.');
    if (error.status === 502 || !env.WARDROBE_IMAGES)
      return say(env, 'ניקוי הרקע נכשל. נסה שוב באמצעות ״קניתי״.');
    return say(env, 'לא התקבל אישור שמירה. אפשר ללחוץ שוב על ״קניתי״.');
  }
  await refreshReview(env, u, entry);
}
export async function checkPurchase(env, id, file, finish) {
  await finish('מכין הדמיה…').catch(() => {});
  let photo;
  try {
    photo = await downloadGarment(env, file);
  } catch {
    return 'הורדת התמונה מטלגרם נכשלה. שלח אותה שוב כתמונה.';
  }
  const result = await reviewGarment(env, id, photo, async bytes => {
    const sent = await sendJpeg(env, bytes, '', { inline_keyboard: [] });
    return sent.message_id;
  });
  if (result.status === 'failed') return result.message;
  if (!result.messageId)
    return {
      limit: 'הגעת למכסה של ' + monthlyRequestLimit + ' בקשות החודש',
      duplicate: 'הבקשה כבר טופלה. לא בוצעה בדיקה נוספת.',
      unavailable: 'חסרה תמונת גוף או הגדרה ליצירת הדמיות.',
    }[result.status];
  const saved = result.status === 'saved';
  const buttons = saved ? markup(result.entry) : { inline_keyboard: [] };
  const caption = result.notice || purchaseCaption(result.entry);
  try {
    await telegram(env, 'editMessageCaption', {
      chat_id: env.TELEGRAM_CHAT_ID,
      message_id: result.messageId,
      caption,
      reply_markup: buttons,
    });
  } catch {
    await say(env, caption, buttons);
  }
  return saved ? '״אהבתי״ ישמור את הפריט באתר הציבורי.' : 'ההדמיה נשלחה. השמירה לא אושרה.';
}
