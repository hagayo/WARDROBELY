import { monthlyRequestLimit } from '../../config/limits.js';
import { allocateBatch } from '../../services/grants.js';
import { media } from '../../config/media.js';
import { catalogKey } from '../../domain/wardrobe.js';
import { renderOutfit, style } from '../looks/styling.js';
import { saveLibraryPhoto } from '../../repositories/inspirations.js';
import { readState } from '../../repositories/state.js';
import { availableItems, verifyItems } from '../../repositories/wardrobe.js';
import { claimPaid } from '../../services/quota.js';
import { digest, localDate } from '../../shared/values.js';

async function exactVersion(env, id, reference, sendImage) {
  const photo = await renderOutfit(env, null, reference);
  const key = await saveLibraryPhoto(env.WARDROBE_BUCKET, 'tryons', id, photo);
  try {
    await sendImage(env, key, 'אני בלוק המקורי');
    return 'הלוק המקורי נשמר בחדר המדידות';
  } catch {
    return 'הלוק המקורי נשמר בחדר המדידות. השליחה לטלגרם נכשלה';
  }
}

async function similarVersion(env, id, reference, date, publish) {
  const bucket = env.WARDROBE_BUCKET;
  const catalog = await readState(bucket, catalogKey);
  const items = availableItems(catalog);
  if (
    !items.some((x) => x.category === 'pants') ||
    !items.some((x) => ['shirts', 'sweaters'].includes(x.category))
  )
    return 'חסרים פריטים זמינים בארון';
  const plan = await style(env, items, 'התאמה לתמונת השראה', {}, reference);
  if (!plan) return 'לא נמצאה התאמה מספקת בארון';
  const [look] = plan;
  await verifyItems(bucket, catalog, plan);
  const photo = await renderOutfit(env, look);
  const batch = await allocateBatch(bucket, date, id);
  const form = new FormData();
  form.set('image', photo);
  form.set('label', look.label);
  for (let attempt = 0; ; attempt++) {
    try {
      const result = await publish(form, env, batch, id);
      return result.status === 201 &&
        result.headers.get('X-Telegram-Delivery') !== '1/1'
        ? 'הלוק מהארון נשמר. השליחה לטלגרם נכשלה'
        : 'הלוק מהארון נשמר לפי תאריך';
    } catch (error) {
      if (error.status !== 409 || attempt >= 2) throw error;
    }
  }
}

async function runInspiration(env, upload, kind, file, finish, { downloadGarment, sendImage, publish }) {
  const bucket = env.WARDROBE_BUCKET;
  if (!env.OPENAI_API_KEY) return 'יצירת לוקים בתשלום עדיין לא הופעלה';
  if (!(await bucket.head('profile/full-body.jpg'))) return 'חסרה תמונת גוף';
  const source = await downloadGarment(env, file);
  const date = localDate();
  // The private upload identity, not a Telegram click, is the billing unit.
  const id =
    'insp_' +
    (await digest(new TextEncoder().encode('inspiration:' + upload))).slice(
      0,
      24,
    );
  const slot = await claimPaid(bucket, id, date);
  if (slot === 'limit')
    return 'הגעת למכסה של ' + monthlyRequestLimit + ' בקשות החודש';
  if (slot === 'duplicate') return 'הבקשה כבר טופלה. בדוק את ההשראות באתר';
  const key = await saveLibraryPhoto(bucket, 'originals', id, source);
  const reference = media + key;
  await finish(
    kind === 'both' ? 'מכין את שתי הגרסאות…' : 'מכין את הלוק…',
  ).catch(() => {});
  const jobs = [];
  if (kind !== 'similar')
    jobs.push({ label: 'הלוק המקורי', task: exactVersion(env, id, reference, sendImage) });
  if (kind !== 'exact')
    jobs.push({
      label: 'הלוק מהארון',
      task: similarVersion(env, id, reference, date, publish),
    });
  const results = await Promise.allSettled(jobs.map((job) => job.task));
  return results
    .map((r, i) =>
      r.status === 'fulfilled' ? r.value : 'יצירת ' + jobs[i].label + ' נכשלה',
    )
    .join('\n');
}

export { runInspiration };
