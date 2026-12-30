import { button, site } from './menu.js';
import { say } from './messages.js';
import { gallery } from './purchases.js';
import { uploadLedger } from './state.js';
import { uploadMenu } from './upload-menu.js';
import { itemBytes } from '../config/limits.js';
import { telegram } from '../integrations/telegram.js';
import { changeRecords } from '../repositories/state.js';
import { digest, localDate } from '../shared/values.js';

// Only the private owner can reach this flow. Keep references out of the public
// catalog, and wait for an explicit category choice before downloading a file.
const uploadHint =
  'שלח תמונה של פריט, לוק שלם או תמונת השראה. לשמירת הרזולוציה המקורית שלח קובץ JPG עד 12MB.';
const uploadChoiceMs = 24 * 60 * 60 * 1000;

// Use the same conditional writes for the two private Telegram records.
const changeUploads = (bucket, apply) =>
  changeRecords(bucket, uploadLedger, apply);
// One verified private owner per Worker. Consume the intent atomically with
// the next valid photo. Receiving a photo never launches paid work.
export async function requestPhoto(env, mode, update) {
  const bucket = env.WARDROBE_BUCKET;
  const prompt = {
    critique:
      'שלח תוך 10 דקות סלפי שבו רואים את הלוק, רצוי מכף רגל ועד ראש. הביקורת בתשלום ורק באישורך.',
    style:
      'שלח תוך 10 דקות צילום פנים אחד מול חלון באור יום אחיד, ללא מסנן או שמש ישירה. האבחון בתשלום ורק באישורך.',
    selfie:
      'שלח צילום גוף אחד שבו רואים היטב את הבגדים והאביזרים. הזיהוי בתשלום ורק באישורך.',
    shop: 'שלח תמונה של בגד. אחר כך תוכל לשמור אותה או לבקש המלצה והדמיה.',
    inspire: 'שלח תמונת השראה כדי לבחור איזו הדמיה ליצור.',
    item: 'שלח תמונה של פריט לבוש אחד לארון. אפשר לשלוח קובץ JPG עד 12MB.',
  }[mode];
  const link =
    mode === 'shop'
      ? await gallery(env)
      : mode === 'inspire'
        ? { text: 'ההשראות שלי', url: site + '?view=inspirations' }
        : null;
  const fresh = await changeUploads(bucket, (records, now) => {
    const key = 'prompt:' + update;
    if (records[key]) return null;
    records[key] = { expires: now + uploadChoiceMs };
    records.next = { mode, update, expires: now + 10 * 60000 };
    return true;
  });
  if (!fresh) return;
  try {
    const cancel = button('ביטול', 'stop:' + update);
    return await say(env, prompt, {
      inline_keyboard: [link ? [link, cancel] : [cancel]],
    });
  } catch (error) {
    await clearPhotoRequest(env, update);
    throw error;
  }
}
export async function clearPhotoRequest(env, update) {
  const bucket = env.WARDROBE_BUCKET;
  return changeUploads(bucket, (records) => {
    if (!records.next || (update && records.next.update !== update))
      return null;
    delete records.next;
    return true;
  });
}

async function offerUpload(env, u) {
  const file = u.documentId || u.photoId;
  if (
    !/^[A-Za-z0-9_=-]{1,512}$/.test(file) ||
    !/^\d{1,15}$/.test(u.sourceMessage)
  )
    return say(env, uploadHint);
  if (u.documentId) {
    if (
      u.documentMime &&
      !['image/jpeg', 'image/jpg', 'application/octet-stream'].includes(
        u.documentMime.toLowerCase(),
      )
    )
      return say(env, 'שלח תמונה רגילה או קובץ JPG.');
    if (Number(u.documentSize) > itemBytes)
      return say(env, 'הקובץ גדול מ־12MB.');
  }
  const id = (
    await digest(
      new TextEncoder().encode('garment:' + u.sourceMessage + ':' + u.update),
    )
  ).slice(0, 24);
  const fresh = await changeUploads(env.WARDROBE_BUCKET, (records, now) => {
    if (records[id]) return null;
    const mode =
      records.next?.mode === 'occasion'
        ? 'critique'
        : records.next?.mode || 'back';
    delete records.next;
    records[id] = {
      file,
      mode,
      ...(mode === 'selfie' ? { revision: 0 } : {}),
      date: localDate(),
      expires: now + uploadChoiceMs,
    };
    if (mode === 'critique') {
      const expires = now + 10 * 60000;
      records[id].step = 'occasion';
      records[id].expires = expires;
      records.next = { mode: 'occasion', id, update: u.update, expires };
    }
    return mode;
  });
  if (!fresh) return;
  try {
    await telegram(env, 'sendMessage', {
      chat_id: env.TELEGRAM_CHAT_ID,
      reply_parameters: { message_id: Number(u.sourceMessage) },
      ...uploadMenu(id, fresh),
    });
  } catch (e) {
    await changeUploads(env.WARDROBE_BUCKET, (records) => {
      if (records[id]?.file && !records[id].busy) {
        if (records.next?.id === id) delete records.next;
        delete records[id];
        return true;
      }
    });
    throw e;
  }
}

export { offerUpload, changeUploads };
