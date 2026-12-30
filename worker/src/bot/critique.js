import { critiqueChannel } from './critique-media.js';
import { consent } from './critique-menu.js';
import { say } from './messages.js';
import { uploadLedger } from './state.js';
import { formatReview, runReview, runUpgrade } from '../features/critique/review.js';
import { telegram } from '../integrations/telegram.js';
import { changeRecords } from '../repositories/state.js';
import { styleFailure } from '../services/model-errors.js';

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
    if (upgrade) return await runUpgrade(env, id, claim, reply, critiqueChannel);
    return await runReview(env, id, claim, edit, critiqueChannel);
  } catch (error) {
    return notify(
      (upgrade ? 'בחירת הפריט לא הושלמה. ' : 'הביקורת לא הושלמה. ') +
        styleFailure('outfit-' + op, error) +
        ' לא יבוצע ניסיון חוזר אוטומטי.',
    );
  }
}
