import { media } from '../../config/media.js';
import { catalogKey } from '../../domain/wardrobe.js';
import { analyze } from './advice.js';
import { purchaseFitting } from '../../prompts/purchase.js';
import { storeFitting } from '../../repositories/purchases.js';
import { readState } from '../../repositories/state.js';
import { availableItems } from '../../repositories/wardrobe.js';
import { asDataUrl } from '../../services/image-data.js';
import { jpeg } from '../../services/jpeg.js';
import { styleFailure } from '../../services/model-errors.js';
import { renderPortrait } from '../../services/portrait.js';
import { claimPaid } from '../../services/quota.js';
import { requireValid } from '../../shared/http.js';
import { localDate } from '../../shared/values.js';

// Two of the 16 edit inputs belong to the wearer and the product.
// Rotate across categories so a large set of shirts cannot crowd out shoes.
function fittingOptions(items) {
  const groups = ['shirts', 'pants', 'shoes', 'sweaters', 'accessories']
    .map(category => items.filter(x => x.category === category));
  const options = [];
  for (let i = 0; options.length < 14 && groups.some(group => i < group.length); i++) {
    for (const group of groups) {
      if (group[i] && options.length < 14) options.push(media + group[i].image);
    }
  }
  return options;
}

// A completed check remains private until the owner taps the heart.
export async function reviewGarment(env, id, file, deliver) {
  requireValid(/^[a-f0-9]{24}$/.test(id));
  const bucket = env.WARDROBE_BUCKET;
  if (!env.OPENAI_API_KEY || !(await bucket.head('profile/full-body.jpg')))
    return { status: 'unavailable' };
  const catalog = await readState(bucket, catalogKey);
  const original = await jpeg(file);
  const slot = await claimPaid(bucket, 'purchase:' + id, localDate());
  if (slot !== 'ok') return { status: slot };
  const source = asDataUrl(original.data);
  const items = availableItems(catalog);
  let preview;
  try {
    preview = await jpeg(await renderPortrait(env, [source, ...fittingOptions(items)], purchaseFitting));
  } catch (error) {
    return { status: 'failed', message: 'יצירת ההדמיה נכשלה. ' + styleFailure('fitting', error, 'purchase') };
  }
  let messageId;
  try {
    messageId = await deliver(preview.data);
    requireValid(Number.isSafeInteger(messageId) && messageId > 0);
  } catch {
    return { status: 'failed', message: 'שליחת ההדמיה לא אושרה בטלגרם. לא הופעל ניתוח.' };
  }
  let review, notice;
  try {
    const prefs = await bucket.get('preferences.json');
    review = await analyze(env, source, preview, items, prefs ? await prefs.json() : {});
    if (!review?.verdict) notice = 'ההדמיה נשלחה. לא התקבלה המלצה ברורה.';
  } catch (error) {
    notice = 'ההדמיה נשלחה. ניתוח הבגד נכשל. ' + styleFailure('analysis', error, 'purchase');
  }
  review ??= { garment: 'פריט לבדיקה' };
  try {
    const saved = await storeFitting(bucket, id, review, original, preview);
    return { ...saved, messageId, notice };
  } catch {
    console.warn('Purchase storage not confirmed');
    return { status: 'unsaved', entry: review, messageId, notice };
  }
}
