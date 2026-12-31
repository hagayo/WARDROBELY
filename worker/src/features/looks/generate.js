import { monthlyRequestLimit } from '../../config/limits.js';
import { allocateBatch } from '../../services/grants.js';
import { archiveKey, catalogKey } from '../../domain/wardrobe.js';
import { renderOutfit, style } from './styling.js';
import { readState } from '../../repositories/state.js';
import { availableItems, canBuildLook, verifyItems } from '../../repositories/wardrobe.js';
import { claimPaid } from '../../services/quota.js';
import { localDate } from '../../shared/values.js';

async function newLooks(env, id, request, { say, publish }) {
  if (!env.OPENAI_API_KEY)
    return say(env, 'יצירת לוקים בתשלום עדיין לא הופעלה');
  if (request.length > 1500) return say(env, 'יש לקצר את הבקשה ל־1,500 תווים');
  const bucket = env.WARDROBE_BUCKET,
    date = localDate();
  const [catalog, ratings, preferences, selections, archive] =
    await Promise.all(
      [
        catalogKey,
        'ratings.json',
        'preferences.json',
        'selections.json',
        archiveKey,
      ].map((k) => readState(bucket, k)),
    );
  const items = availableItems(catalog);
  if (
    !canBuildLook(items) ||
    !(await bucket.head('profile/full-body.jpg'))
  )
    return say(env, 'חסרים פריטים או תמונת גוף');
  const claim = await claimPaid(bucket, id, date);
  if (claim === 'duplicate') return;
  if (claim === 'limit')
    return say(env, `הגעת למכסה של ${monthlyRequestLimit} בקשות החודש`);
  const batch = await allocateBatch(bucket, date, 'telegram:' + id);
  await say(env, 'מכין שלושה לוקים לפי הבקשה שלך');
  const plan = await style(env, items, request, {
    ratings: ratings.value.slice(-20),
    preferences: preferences.value,
    selections: selections.value.slice(-10),
    todayLooks: archive.value
      .filter((entry) => entry.date === date)
      .flatMap((entry) => entry.labels),
  });
  if (!plan)
    return say(env, 'לא נמצאו שלושה שילובים מתאימים. לא הופעלה יצירת תמונות.');
  const files = await Promise.all(plan.map((look) => renderOutfit(env, look)));
  await verifyItems(bucket, catalog, plan);
  const outfits = files.map((image, i) => ({ image, label: plan[i].label }));
  if (!(await publish(env, batch, outfits)))
    await say(
      env,
      'הלוקים נשמרו באתר. כדי לקבל אותם שוב שלח ״היום״.',
    ).catch(() => {});
}

export { newLooks };
