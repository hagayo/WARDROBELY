import { occasionOffer } from './critique-bot.js';
import { styleOffer } from './style-bot.js';
import { selfieOffer } from './selfies.js';
import { garmentNames } from './review-index.js';
import { cleanItemPhoto } from './item-photo.js';
import { saveFavorite } from './purchases.js';
import { checkPurchase, gallery } from './purchase-bot.js';
import { digest, localDate, changeRecords } from './core.js';
import { addItem } from './catalog.js';
import { allocateBatch } from './grants.js';
import { publish } from './archive.js';
import { runInspiration } from './inspirations.js';
import {
  telegram,
  say,
  button,
  site,
  itemBytes,
  downloadGarment,
  uploadLedger,
} from './telegram.js';

// Only the private owner can reach this flow. Keep references out of the public
// catalog, and wait for an explicit category choice before downloading a file.
const uploadHint =
  'שלח תמונה של פריט, לוק שלם או תמונת השראה. לשמירת הרזולוציה המקורית שלח קובץ JPG עד 12MB.';
const uploadChoiceMs = 24 * 60 * 60 * 1000;
const uploadLeaseMs = 2 * 60 * 1000;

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

async function acceptUpload(env, u, id, kind, ack) {
  // Legacy buttons may only open the new menu, never start a paid check.
  if (kind === 'purchase') kind = 'shop';
  const navigate = ['mine', 'inspire', 'back', 'shop'].includes(kind);
  const save = kind === 'save';
  const purchase = kind === 'check';
  const inspired = ['exact', 'similar', 'both'].includes(kind);
  if (
    !navigate &&
    !inspired &&
    !save &&
    !purchase &&
    kind !== 'cancel' &&
    kind !== 'look' &&
    !Object.hasOwn(garmentNames, kind)
  )
    return ack('קטגוריה לא מוכרת');
  const bucket = env.WARDROBE_BUCKET;
  const claim = await changeUploads(bucket, (records, now) => {
    const row = records[id];
    if (
      !row?.file ||
      row.mode === 'selfie' ||
      row.mode === 'style' ||
      row.mode === 'critique' ||
      row.busy > now
    )
      return null;
    if (kind === 'cancel') {
      records[id] = { expires: row.expires };
      return { cancelled: true };
    }
    if (navigate) {
      if (kind !== 'back' && row.mode !== 'back') return null;
      row.mode = kind;
      return { navigate: kind };
    }
    // Older pending uploads have no mode and can still use their personal buttons.
    const required = purchase || save ? 'shop' : inspired ? 'inspire' : 'mine';
    const itemOnly = row.mode === 'item' && Object.hasOwn(garmentNames, kind);
    if (!itemOnly && (row.mode ?? 'mine') !== required) return null;
    row.busy = now + (inspired || purchase ? 6 * 60000 : uploadLeaseMs);
    return { file: row.file, date: row.date || localDate(), busy: row.busy };
  });
  if (!claim) return ack('הבקשה כבר טופלה, בטיפול או פגה');
  await ack();
  const finish = (text, reply_markup = { inline_keyboard: [] }) =>
    telegram(env, 'editMessageText', {
      chat_id: env.TELEGRAM_CHAT_ID,
      message_id: Number(u.messageId),
      text,
      reply_markup,
    }).catch(() => say(env, text, reply_markup));
  if (claim.navigate)
    return telegram(env, 'editMessageText', {
      chat_id: env.TELEGRAM_CHAT_ID,
      message_id: Number(u.messageId),
      ...uploadMenu(id, claim.navigate),
    });
  if (claim.cancelled) return finish('ההוספה בוטלה');
  if (inspired || purchase) {
    let status;
    try {
      status = purchase
        ? await checkPurchase(env, id, claim.file, finish)
        : await runInspiration(env, id, kind, claim.file, finish);
    } catch {
      status = purchase
        ? 'אירעה תקלה בעיבוד או בשמירת בדיקת הקנייה. הבדיקה לא תופעל שוב אוטומטית.'
        : 'הפעולה לא הושלמה. בדוק את ההשראות באתר לפני ניסיון נוסף.';
    }
    await changeUploads(bucket, (records) => {
      if (records[id]?.busy !== claim.busy) return null;
      records[id] = { expires: records[id].expires };
      return true;
    });
    return finish(status);
  }
  try {
    const file = await downloadGarment(env, claim.file);
    if (save) {
      await saveFavorite(bucket, id, file);
    } else if (kind === 'look') {
      // Use the upload date even if the owner taps after midnight in Israel.
      const batch = await allocateBatch(
        bucket,
        claim.date,
        'uploaded-look-' + id,
      );
      const form = new FormData();
      form.set('image', file);
      form.set('label', 'הלוק שלי');
      // Retry the same batch if another upload committed the archive first.
      for (let attempt = 0; ; attempt++) {
        try {
          await publish(form, env, batch);
          break;
        } catch (e) {
          if (e.status !== 409 || attempt >= 2) throw e;
        }
      }
    } else {
      const cleaned = await cleanItemPhoto(env.WARDROBE_IMAGES, file);
      await addItem(bucket, kind, garmentNames[kind], cleaned, {
        uploadId: id,
      });
    }
  } catch (error) {
    const invalid = error.status === 413 || error.status === 415;
    await changeUploads(bucket, (records) => {
      const row = records[id];
      if (row?.busy !== claim.busy) return null;
      if (invalid) records[id] = { expires: row.expires };
      else delete row.busy;
      return true;
    });
    if (
      !save &&
      kind !== 'look' &&
      (error.status === 502 || (error.status === 503 && !env.WARDROBE_IMAGES))
    )
      return say(env, 'ניקוי הרקע נכשל. הפריט לא נוסף. נסה שוב באותו כפתור.');
    if (invalid)
      return finish(
        error.status === 413
          ? 'התמונה גדולה מדי. שלח JPG עד 12MB ועד 32 מגה פיקסל.'
          : 'הקובץ אינו JPG תקין. שלח תמונה רגילה או קובץ JPG.',
      );
    if (save) return say(env, 'השמירה לא אומתה. אפשר לנסות שוב באותו כפתור.');
    return say(
      env,
      kind === 'look'
        ? 'השמירה לא אומתה. בדוק את הארכיון לפני ניסיון חוזר.'
        : 'השמירה לא אומתה. בדוק את הארון לפני ניסיון חוזר.',
    );
  }
  await changeUploads(bucket, (records) => {
    if (records[id]?.busy !== claim.busy) return null;
    records[id] = { expires: records[id].expires };
    return true;
  });
  if (save)
    return finish('נשמר ב״בגדים שאהבתי״ ✓', {
      inline_keyboard: [[await gallery(env)]],
    });
  return finish(
    kind === 'look' ? 'הלוק נשמר ✓' : 'נשמר בארון ✓ ' + garmentNames[kind],
  );
}

export { offerUpload, acceptUpload };
