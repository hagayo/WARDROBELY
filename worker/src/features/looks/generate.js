import { monthlyRequestLimit } from '../../config/limits.js';
import { allocateBatch } from '../../services/grants.js';
import { archiveKey, catalogKey } from '../../domain/wardrobe.js';
import { renderOutfit, style } from './styling.js';
import { readState } from '../../repositories/state.js';
import { availableItems, verifyItems } from '../../repositories/wardrobe.js';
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
    !items.some((x) => x.category === 'pants') ||
    !items.some((x) => ['shirts', 'sweaters'].includes(x.category)) ||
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
  const form = new FormData();
  files.forEach((file, i) => {
    form.append('image', file);
    form.append('label', plan[i].label);
  });
  for (let i = 0; i < 3; i++) {
    try {
      const result = await publish(form, env, batch);
      if (
        result.status === 201 &&
        result.headers.get('X-Telegram-Delivery') !== '3/3'
      )
        await say(
          env,
          'הלוקים נשמרו באתר. כדי לקבל אותם שוב שלח ״היום״.',
        ).catch(() => {});
      return;
    } catch (err) {
      if (err.status !== 409 || i === 2) throw err;
    }
  }
}

export { newLooks };
