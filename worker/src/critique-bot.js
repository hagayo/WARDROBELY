import { catalogKey, changeRecords, localDate, readState } from './core.js';
import {
  button,
  downloadGarment,
  say,
  telegram,
  telegramPhotoMaxBytes,
  uploadLedger,
} from './telegram.js';
import { claimPaid, monthlyRequestLimit } from './quota.js';
import { styleHints } from './style-store.js';
import { StyleError, styleFailure } from './style-errors.js';
import { availableItems, verifyItems } from './models.js';
import {
  critique,
  selectSwap,
  editSelfie,
  selfieUrl,
} from './critique-models.js';
import { compareSelfie } from './critique-photo.js';

const lifetime = 10 * 60000;
const action = (id, op, label) => button(label, 'fit:' + id + ':' + op);
const cancel = (id) => action(id, 'cancel', 'ביטול');
const paid = (id) => action(id, 'review', 'ביקורת בתשלום');

export const occasionOffer = (id) => ({
  text: 'לאיזה אירוע הלוק מיועד? כתוב בקצרה או דלג.',
  reply_markup: {
    inline_keyboard: [[action(id, 'skip', 'דלג על האירוע'), cancel(id)]],
  },
});
const consent = (id, occasion) => ({
  text:
    (occasion ? 'האירוע שבחרת הוא ' + occasion + '.\n' : '') +
    'הביקורת תשתמש בבקשה אחת בתשלום. הסלפי, פרטי האירוע והגוונים והסגנונות מהאבחון אם קיים יישלחו ל־OpenAI. התמונה לא תפורסם באתר.',
  reply_markup: { inline_keyboard: [[paid(id), cancel(id)]] },
});

function setOccasion(records, id, occasion) {
  const row = records[id];
  if (
    records.next?.mode !== 'occasion' ||
    records.next.id !== id ||
    row?.mode !== 'critique' ||
    row.step !== 'occasion'
  )
    return null;
  delete records.next;
  row.step = 'review';
  row.occasion = occasion;
  return { id, occasion };
}

// Only ordinary text immediately following this photo can supply context.
// Commands and other menu choices keep their normal routing.
export async function acceptOccasion(env, text, update) {
  const occasion = text
    .normalize('NFC')
    .replace(/\p{Cf}/gu, '')
    .replace(/\s+/gu, ' ')
    .trim();
  const result = await changeRecords(
    env.WARDROBE_BUCKET,
    uploadLedger,
    (records, now) => {
      const key = 'occasion:' + update;
      if (records[key]) return { duplicate: true };
      if (
        records.next?.mode !== 'occasion' ||
        Number(update) <= Number(records.next.update)
      )
        return null;
      records[key] = { expires: now + 86400000 };
      if (
        !occasion ||
        occasion.length > 180 ||
        /[<>@\p{Cc}]|https?:|www\./iu.test(occasion)
      )
        return { invalid: true };
      return setOccasion(records, records.next.id, occasion);
    },
  );
  if (!result) return false;
  if (result.duplicate) return true;
  if (result.invalid)
    await say(
      env,
      'כתוב את סוג האירוע בעד 180 תווים, ללא קישורים, או לחץ על דילוג בהודעה הקודמת.',
    );
  else {
    const offer = consent(result.id, result.occasion);
    await say(env, offer.text, offer.reply_markup);
  }
  return true;
}

function formatReview(review) {
  return [
    'ציון ללוק ' + review.score + '/10',
    'מה עובד יחד? ' + review.strengths,
    'צבעים · ' + review.colors,
    'גזרה ופרופורציות · ' + review.fit,
    review.occasion && 'התאמה לאירוע · ' + review.occasion,
    'מה כדאי לשנות או לשמר? ' + review.improvement,
  ]
    .filter(Boolean)
    .join('\n\n');
}

async function loadSelfie(env, file) {
  try {
    return await downloadGarment(env, file);
  } catch {
    throw new StyleError(
      'photo',
      'לא הצלחתי לקרוא את הסלפי. שלח תמונה רגילה או קובץ JPG עד 12MB.',
    );
  }
}
async function reserve(bucket, id, stage) {
  const slot = await claimPaid(bucket, 'fit:' + id + ':' + stage, localDate());
  if (slot === 'limit')
    throw new StyleError(
      'limit',
      'הגעת למכסה של ' + monthlyRequestLimit + ' בקשות החודש.',
    );
  if (slot !== 'ok') throw new StyleError('duplicate', 'הבקשה כבר טופלה.');
}

async function runReview(env, id, row, edit) {
  const bucket = env.WARDROBE_BUCKET;
  await edit('בודקת את הלוק שלך…');
  const selfie = await selfieUrl(await loadSelfie(env, row.file));
  const context = { occasion: row.occasion, ...(await styleHints(bucket)) };
  await reserve(bucket, id, 'review');
  const review = await critique(env, selfie, context);
  if (review.retry) return edit(review.retry);
  const text = formatReview(review);
  // An optional upgrade must never prevent delivery of a paid critique.
  if (!env.WARDROBE_IMAGES?.input) return edit(text);
  let saved;
  try {
    if (!availableItems(await readState(bucket, catalogKey)).length)
      return edit(text);
    saved = await changeRecords(bucket, uploadLedger, (records, now) => {
      if (records[id]?.step !== 'consumed') return null;
      records[id] = {
        mode: 'critique',
        step: 'upgrade',
        file: row.file,
        occasion: row.occasion,
        review,
        expires: now + lifetime,
      };
      return true;
    });
  } catch {
    return edit(text + '\n\nהשדרוג מהארון אינו זמין כרגע.');
  }
  if (!saved) return edit(text);
  return edit(
    text +
      '\n\nהשדרוג זמין ל־10 דקות. בלחיצה יישלחו הסלפי, הביקורת ופריטי הארון ל־OpenAI. בחירת פריט והדמיה ינצלו עד שתי בקשות בתשלום.',
    {
      inline_keyboard: [[action(id, 'upgrade', '✨ המלצה לשדרוג הלוק')]],
    },
  );
}

async function runUpgrade(env, id, row, reply) {
  const bucket = env.WARDROBE_BUCKET;
  const catalog = await readState(bucket, catalogKey);
  const items = availableItems(catalog);
  if (!items.length) return reply('אין כרגע פריטים זמינים להחלפה בארון.');
  if (!env.WARDROBE_IMAGES?.input)
    return reply('שירות ההשוואה אינו זמין כרגע. לא הופעלה בקשה בתשלום.');
  const source = await loadSelfie(env, row.file);
  const selfie = await selfieUrl(source);
  const context = {
    occasion: row.occasion,
    review: row.review,
    ...(await styleHints(bucket)),
  };
  await reserve(bucket, id, 'swap');
  const swap = await selectSwap(env, selfie, context, items);
  if (!swap.item) return reply(swap.reason);
  const check = async () => {
    try {
      await verifyItems(bucket, catalog, [{ pieces: [swap.item] }]);
      if (!(await bucket.head(swap.item.image))) throw Error();
    } catch {
      throw new StyleError('stale', 'הפריט שנבחר כבר לא זמין בארון.');
    }
  };
  await check();
  const advice =
    'במקום ' +
    swap.current +
    ' הייתי בוחרת ' +
    swap.replacement +
    ' מהארון שלך.\n' +
    swap.reason;
  await reply(advice);
  try {
    await reserve(bucket, id, 'image');
    const edited = await editSelfie(env, selfie, swap);
    const image = await compareSelfie(env.WARDROBE_IMAGES, source, edited);
    await check();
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
  } catch (error) {
    return reply(
      'הצגת ההדמיה לא הושלמה. ' +
        styleFailure('outfit-image', error) +
        ' לא יבוצע ניסיון חוזר אוטומטי.',
    );
  }
}

export async function critiqueAction(env, u, id, op, ack) {
  const bucket = env.WARDROBE_BUCKET;
  // Consume each confirmation before the first download. Keep a tombstone
  // for duplicate delivery, without keeping a photo or report after upgrade.
  const claim = await changeRecords(bucket, uploadLedger, (records, now) => {
    const row = records[id];
    if (row?.mode !== 'critique' || !row.file) return null;
    if (op === 'skip') return setOccasion(records, id, '');
    if (op === 'cancel') {
      if (!['occasion', 'review'].includes(row.step)) return null;
      if (records.next?.id === id) delete records.next;
    } else if (op !== row.step) return null;
    records[id] = { step: 'consumed', expires: now + 86400000 };
    return row;
  });
  if (!claim) return ack('הבקשה כבר טופלה או פגה');
  await ack();
  const reply = (text, reply_markup = { inline_keyboard: [] }) =>
    say(env, text, reply_markup);
  const target = {
    chat_id: env.TELEGRAM_CHAT_ID,
    message_id: Number(u.messageId),
  };
  const edit = (text, reply_markup = { inline_keyboard: [] }) =>
    telegram(env, 'editMessageText', { ...target, text, reply_markup }).catch(
      () => reply(text, reply_markup),
    );
  if (op === 'cancel') return edit('הביקורת בוטלה');
  if (op === 'skip') {
    const offer = consent(id, '');
    return edit(offer.text, offer.reply_markup);
  }
  const upgrade = op === 'upgrade';
  if (upgrade)
    await telegram(env, 'editMessageText', {
      ...target,
      text: formatReview(claim.review),
      reply_markup: { inline_keyboard: [] },
    }).catch(() => {});
  const notify = upgrade ? reply : edit;
  if (!env.OPENAI_API_KEY) return notify('שירות הבינה אינו זמין כרגע.');
  try {
    if (upgrade) return await runUpgrade(env, id, claim, reply);
    return await runReview(env, id, claim, edit);
  } catch (error) {
    return notify(
      (upgrade ? 'בחירת הפריט לא הושלמה. ' : 'הביקורת לא הושלמה. ') +
        styleFailure('outfit-' + op, error) +
        ' לא יבוצע ניסיון חוזר אוטומטי.',
    );
  }
}
