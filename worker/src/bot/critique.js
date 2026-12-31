import { critiqueChannel } from './critique-media.js';
import { consent } from './critique-menu.js';
import { conversation, say } from './messages.js';
import { claimUpload, changeUploads } from './state.js';
import { formatReview, runReview, runUpgrade } from '../features/critique/review.js';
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
  const result = await changeUploads(
    env.WARDROBE_BUCKET,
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
  const claim = await claimUpload(bucket, id, ack, (row, records, now) => {
    if (row?.mode !== 'critique' || !row.file) return null;
    if (op === 'skip') return setOccasion(records, id, '');
    if (op === 'cancel') {
      if (!['occasion', 'review'].includes(row.step)) return null;
      if (records.next?.id === id) delete records.next;
    } else if (op !== row.step) return null;
    records[id] = { step: 'consumed', expires: now + 86400000 };
    return row;
  });
  if (!claim) return;
  const { reply, edit, update } = conversation(env, u.messageId);
  if (op === 'cancel') return edit('הביקורת בוטלה');
  if (op === 'skip') {
    const offer = consent(id, '');
    return edit(offer.text, offer.reply_markup);
  }
  const upgrade = op === 'upgrade';
  if (upgrade) await update(formatReview(claim.review)).catch(() => {});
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
