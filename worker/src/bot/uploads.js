import { allocateBatch } from '../services/grants.js';
import { conversation, say } from './messages.js';
import { changeUploads, claimUpload } from './state.js';
import { checkPurchase, gallery } from './purchases.js';
import { uploadMenu } from './upload-menu.js';
import { runInspiration } from '../features/inspirations/run.js';
import { publishOutfits as publish } from './publish.js';
import { downloadGarment, sendImage } from '../integrations/telegram.js';
import { addItem } from '../repositories/catalog.js';
import { saveFavorite } from '../repositories/purchases.js';
import { garmentNames } from '../repositories/review-index.js';
import { cleanItemPhoto } from '../services/item-photo.js';
import { localDate } from '../shared/values.js';

const uploadLeaseMs = 2 * 60 * 1000;

function releaseUpload(bucket, id, busy, retry = false) {
  return changeUploads(bucket, records => {
    const row = records[id];
    if (row?.busy !== busy) return null;
    if (retry) delete row.busy;
    else records[id] = { expires: row.expires };
    return true;
  });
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
  const claim = await claimUpload(bucket, id, ack, (row, records, now) => {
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
  }, 'הבקשה כבר טופלה, בטיפול או פגה');
  if (!claim) return;
  const { edit: finish, update } = conversation(env, u.messageId);
  if (claim.navigate) {
    const { text, reply_markup } = uploadMenu(id, claim.navigate);
    return update(text, reply_markup);
  }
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
    await releaseUpload(bucket, id, claim.busy);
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
      await publish(env, batch, [{ image: file, label: 'הלוק שלי' }]);
    } else {
      const cleaned = await cleanItemPhoto(env.WARDROBE_IMAGES, file);
      await addItem(bucket, kind, garmentNames[kind], cleaned, {
        uploadId: id,
      });
    }
  } catch (error) {
    const invalid = error.status === 413 || error.status === 415;
    await releaseUpload(bucket, id, claim.busy, !invalid);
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
  await releaseUpload(bucket, id, claim.busy);
  if (save)
    return finish('נשמר ב״בגדים שאהבתי״ ✓', {
      inline_keyboard: [[await gallery(env)]],
    });
  return finish(
    kind === 'look' ? 'הלוק נשמר ✓' : 'נשמר בארון ✓ ' + garmentNames[kind],
  );
}

export { acceptUpload };
