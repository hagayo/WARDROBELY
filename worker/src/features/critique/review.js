import { monthlyRequestLimit } from '../../config/limits.js';
import { catalogKey } from '../../domain/wardrobe.js';
import { critique, editSelfie, selectSwap, selfieUrl } from './models.js';
import { styleHints } from '../../repositories/personal-style.js';
import { changeRecords, readState } from '../../repositories/state.js';
import { availableItems, verifyItems } from '../../repositories/wardrobe.js';
import { compareSelfie } from '../../services/critique-photo.js';
import { StyleError, styleFailure } from '../../services/model-errors.js';
import { claimPaid } from '../../services/quota.js';
import { localDate } from '../../shared/values.js';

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

async function loadSelfie(env, file, downloadGarment) {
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

async function runReview(env, id, row, edit, { downloadGarment, uploadLedger, lifetime, upgradeButton }) {
  const bucket = env.WARDROBE_BUCKET;
  await edit('בודקת את הלוק שלך…');
  const selfie = await selfieUrl(await loadSelfie(env, row.file, downloadGarment));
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
    upgradeButton(id),
  );
}

async function runUpgrade(env, id, row, reply, { downloadGarment, sendComparison }) {
  const bucket = env.WARDROBE_BUCKET;
  const catalog = await readState(bucket, catalogKey);
  const items = availableItems(catalog);
  if (!items.length) return reply('אין כרגע פריטים זמינים להחלפה בארון.');
  if (!env.WARDROBE_IMAGES?.input)
    return reply('שירות ההשוואה אינו זמין כרגע. לא הופעלה בקשה בתשלום.');
  const source = await loadSelfie(env, row.file, downloadGarment);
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
    await sendComparison(env, image, swap);
  } catch (error) {
    return reply(
      'הצגת ההדמיה לא הושלמה. ' +
        styleFailure('outfit-image', error) +
        ' לא יבוצע ניסיון חוזר אוטומטי.',
    );
  }
}

export { runReview, runUpgrade, formatReview };
