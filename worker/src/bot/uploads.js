import { allocateBatch } from '../services/grants.js';
import { say } from './messages.js';
import { changeUploads } from './photo-request.js';
import { checkPurchase, gallery } from './purchases.js';
import { uploadMenu } from './upload-menu.js';
import { runInspiration } from '../features/inspirations/run.js';
import { publish } from './publish.js';
import { downloadGarment, sendImage, telegram } from '../integrations/telegram.js';
import { addItem } from '../repositories/catalog.js';
import { saveFavorite } from '../repositories/purchases.js';
import { garmentNames } from '../repositories/review-index.js';
import { cleanItemPhoto } from '../services/item-photo.js';
import { localDate } from '../shared/values.js';

const uploadLeaseMs = 2 * 60 * 1000;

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
        : await runInspiration(env, id, kind, claim.file, finish, {
            downloadGarment,
            sendImage: (env, key, caption) => sendImage(env, key, caption, { inline_keyboard: [] }),
            publish,
          });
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

export { acceptUpload };
