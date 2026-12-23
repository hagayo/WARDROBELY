import {
  site,
  button,
  telegram,
  sendImage,
  say,
  downloadGarment,
} from './telegram.js';
import { garmentNames } from './review-index.js';
import { buyReview, reviewGarment, selectReview } from './purchases.js';
import { monthlyRequestLimit } from './quota.js';
import { signTicket, ticketLifetime } from './grants.js';

async function gallery(env) {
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
  return say(
    env,
    'שלח תמונה של בגד ובחר ״כדאי לי לקנות?״. הבדיקה כוללת המלצה והדמיה אחת בתשלום. הקישור מאפשר לסמן לב או ״קניתי״ למשך 10 דקות. שמור אותו לעצמך.',
    { inline_keyboard: [[await gallery(env)]] },
  );
}
async function markup(env, entry) {
  return {
    inline_keyboard: [
      [
        button(
          entry.liked ? '♥ אהבתי' : '♡ אהבתי',
          'heart:' + entry.id + ':' + (entry.liked ? '0' : '1'),
        ),
        entry.itemId
          ? button('✓ קניתי', 'bought:' + entry.id)
          : button('קניתי', 'buy:' + entry.id),
      ],
      [await gallery(env)],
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
    reply_markup: await markup(env, entry),
  }).catch(() => {});
}
export async function purchaseGarment(env, u, id, kind, ack) {
  await ack('מוסיף לארון…');
  let entry;
  try {
    entry = await buyReview(env, id, kind);
  } catch (error) {
    if (error.status === 422) {
      const buttons = Object.entries(garmentNames).map(([type, label]) =>
        button(label, 'buy:' + id + ':' + type),
      );
      return say(env, 'מה סוג הפריט בבדיקה הישנה?', {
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
  await finish('בודק התאמה לארון ומכין הדמיה…').catch(() => {});
  const result = await reviewGarment(env, id, await downloadGarment(env, file));
  if (result.status !== 'saved')
    return {
      limit: 'הגעת למכסה של ' + monthlyRequestLimit + ' בקשות החודש',
      duplicate: 'הבקשה כבר טופלה. בדוק את ״בגדים שאהבתי״.',
      unavailable: 'חסרה תמונת גוף או הגדרה ליצירת הדמיות.',
      unclear: 'לא זיהיתי פריט אחד ברור. שלח צילום ממוקד של הבגד.',
    }[result.status];
  const { entry } = result;
  try {
    await sendImage(
      env,
      entry.tryon,
      [entry.garment + ' · ' + entry.verdict, entry.summary, entry.advice].join(
        '\n\n',
      ),
      await markup(env, entry),
    );
    return 'הבדיקה נשמרה ב״בגדים שאהבתי״';
  } catch {
    return 'הבדיקה נשמרה ב״בגדים שאהבתי״. שליחת התמונה נכשלה.';
  }
}
