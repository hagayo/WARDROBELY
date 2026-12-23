import { garmentNames } from './review-index.js';
import { cleanItemPhoto } from './item-photo.js';
import { checkPurchase } from './purchase-bot.js';
import { digest, localDate, changeRecords } from './core.js';
import { addItem } from './catalog.js';
import { allocateBatch } from './grants.js';
import { publish } from './archive.js';
import { runInspiration } from './inspirations.js';
import {
  telegram,
  say,
  button,
  itemBytes,
  downloadGarment,
} from './telegram.js';

// Only the private owner can reach this flow. Keep references out of the public
// catalog, and wait for an explicit category choice before downloading a file.
const uploadHint =
  'שלח תמונה של פריט, לוק שלם או תמונת השראה. לשמירת הרזולוציה המקורית שלח קובץ JPG עד 12MB.';
const uploadLedger = 'internal/telegram-uploads.json';
const uploadChoiceMs = 24 * 60 * 60 * 1000;
const uploadLeaseMs = 2 * 60 * 1000;

// Use the same conditional writes for the two private Telegram records.
const changeUploads = (bucket, apply) =>
  changeRecords(bucket, uploadLedger, apply);
function uploadMenu(id, mode) {
  const pick = (kind, label) =>
    button(label || garmentNames[kind], 'add:' + id + ':' + kind);
  const cancel = pick('cancel', 'ביטול');
  const back = [pick('back', 'חזרה'), cancel];
  if (mode === 'mine')
    return {
      text: 'בחר קטגוריה לפרסום באתר. הרקע ינוקה אוטומטית בצילום של פריט בודד.',
      reply_markup: {
        inline_keyboard: [
          [pick('shirts'), pick('sweaters')],
          [pick('pants'), pick('shorts')],
          [pick('coats'), pick('shoes')],
          [pick('accessories'), pick('look', 'הוספת לוק')],
          back,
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
    text: 'מה תרצה לעשות עם התמונה? בדיקת קנייה כוללת הדמיה בתשלום. התמונה והתוצאה יפורסמו באתר הציבורי.',
    reply_markup: {
      inline_keyboard: [
        [pick('mine', 'תמונה שלי'), pick('inspire', 'תמונת השראה')],
        [pick('purchase', 'כדאי לי לקנות?')],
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
    records[id] = {
      file,
      mode: 'back',
      date: localDate(),
      expires: now + uploadChoiceMs,
    };
    return true;
  });
  if (!fresh) return;
  try {
    await telegram(env, 'sendMessage', {
      chat_id: env.TELEGRAM_CHAT_ID,
      reply_parameters: { message_id: Number(u.sourceMessage) },
      ...uploadMenu(id),
    });
  } catch (e) {
    await changeUploads(env.WARDROBE_BUCKET, (records) => {
      if (records[id]?.file && !records[id].busy) {
        delete records[id];
        return true;
      }
    });
    throw e;
  }
}

async function acceptUpload(env, u, id, kind, ack) {
  const navigate = ['mine', 'inspire', 'back'].includes(kind);
  const purchase = kind === 'purchase';
  const inspired = ['exact', 'similar', 'both'].includes(kind);
  if (
    !navigate &&
    !inspired &&
    !purchase &&
    kind !== 'cancel' &&
    kind !== 'look' &&
    !Object.hasOwn(garmentNames, kind)
  )
    return ack('קטגוריה לא מוכרת');
  const bucket = env.WARDROBE_BUCKET;
  const claim = await changeUploads(bucket, (records, now) => {
    const row = records[id];
    if (!row?.file || row.busy > now) return null;
    if (kind === 'cancel') {
      records[id] = { expires: row.expires };
      return { cancelled: true };
    }
    if (navigate) {
      row.mode = kind;
      return { navigate: true };
    }
    // Older pending uploads have no mode and can still use their personal buttons.
    if (
      (row.mode ?? 'mine') !==
      (purchase ? 'back' : inspired ? 'inspire' : 'mine')
    )
      return null;
    row.busy = now + (inspired || purchase ? 6 * 60000 : uploadLeaseMs);
    return { file: row.file, date: row.date || localDate(), busy: row.busy };
  });
  if (!claim) return ack('הבקשה כבר טופלה, בטיפול או פגה');
  await ack();
  const finish = (text) =>
    telegram(env, 'editMessageText', {
      chat_id: env.TELEGRAM_CHAT_ID,
      message_id: Number(u.messageId),
      text,
      reply_markup: { inline_keyboard: [] },
    }).catch(() => say(env, text));
  if (claim.navigate)
    return telegram(env, 'editMessageText', {
      chat_id: env.TELEGRAM_CHAT_ID,
      message_id: Number(u.messageId),
      ...uploadMenu(id, kind),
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
        ? 'בדיקת הקנייה לא הושלמה. בדוק את ״בגדים שאהבתי״ לפני ניסיון נוסף.'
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
    if (kind === 'look') {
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
  return finish(
    kind === 'look' ? 'הלוק נשמר ✓' : 'נשמר בארון ✓ ' + garmentNames[kind],
  );
}

export { uploadHint, offerUpload, acceptUpload };
