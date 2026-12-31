import { action, closet } from './callbacks.js';
import { acceptOccasion } from './critique.js';
import { deliver } from './delivery.js';
import {
  addButton,
  closetButton,
  inspireButton,
  newButton,
  purchaseButton,
  site,
  suitcaseButton,
  todayButton,
} from './menu.js';
import { publishOutfits as publish } from './publish.js';
import { say } from './messages.js';
import { clearPhotoRequest, offerUpload, requestPhoto } from './photo-request.js';
import { openReviews } from './purchases.js';
import { showStyle } from './style.js';
import { archiveKey } from '../domain/wardrobe.js';
import { newLooks } from '../features/looks/generate.js';
import { readState } from '../repositories/state.js';
import { json } from '../shared/http.js';
import { localDate } from '../shared/values.js';

const photoActions = new Map([
  [purchaseButton, 'shop'],
  ['כדאי לקנות?', 'shop'],
  ['🛍️ כדאי לי לקנות?', 'shop'],
  ['כדאי לי לקנות?', 'shop'],
  ['כדאי לי לקנות את הבגד הזה?', 'shop'],
  [inspireButton, 'inspire'],
  ['השראה', 'inspire'],
  [addButton, 'item'],
  ['איך אני נראה?', 'critique'],
]);

async function telegramUpdate(env, u) {
  const callback = Boolean(u.callback),
    owner = env.TELEGRAM_CHAT_ID;
  if (
    !/^\d{1,16}$/.test(u.update) ||
    (callback
      ? u.actor !== owner ||
        u.destination !== owner ||
        u.kind !== 'private' ||
        u.bot !== env.TELEGRAM_BOT_TOKEN.split(':')[0] ||
        !/^\d+$/.test(u.messageId)
      : u.user !== owner || u.chat !== owner || u.type !== 'private')
  )
    return json({ ignored: true });
  const text = (u.text || '').trim();
  try {
    if (callback) {
      await action(env, u);
      return json({ ok: true });
    }
    if (u.photoId || u.documentId) {
      await offerUpload(env, u);
      return json({ ok: true });
    }
    const mode = photoActions.get(text);
    if (mode) {
      await requestPhoto(env, mode, u.update);
      return json({ ok: true });
    }
    if (
      text &&
      !text.startsWith('/') &&
      ![
        newButton,
        todayButton,
        closetButton,
        suitcaseButton,
        'היום',
        'מזוודה',
        'בגדים שאהבתי',
        'אבחון צבעים וסטייל',
      ].includes(text) &&
      (await acceptOccasion(env, text, u.update))
    )
      return json({ ok: true });
    await clearPhotoRequest(env);
    if (text === 'אבחון צבעים וסטייל' || text === '/start wardrobely_style') {
      if (!(await showStyle(env))) await requestPhoto(env, 'style', u.update);
    } else if (['בגדים שאהבתי', '/start wardrobely_likes'].includes(text))
      await openReviews(env);
    else if (text === 'היום' || text === todayButton) {
      const date = localDate();
      const entries = (
        await readState(env.WARDROBE_BUCKET, archiveKey)
      ).value.filter((row) => row.date === date);
      if (!entries.length) await say(env, 'עדיין אין לוקים להיום');
      else {
        const count = await deliver(env, entries);
        if (count !== entries.reduce((s, x) => s + x.outfits.length, 0))
          await say(env, 'חלק מהתמונות לא נשלחו. אפשר לנסות שוב עם ״היום״');
      }
    } else if (text === suitcaseButton || text === 'מזוודה') {
      await say(env, 'תכנן מזוודה לפי יעדים ומזג האוויר', {
        inline_keyboard: [
          [{ text: '🧳 תכנון מזוודה', url: site + '?view=suitcase' }],
        ],
      });
    } else if (text === closetButton) await closet(env);
    else if (/^לוק\s*:\s*\S/u.test(text))
      await newLooks(env, u.update, text.replace(/^לוק\s*:\s*/u, ''), { say, publish });
    else if (text === newButton || /^לוק\s*:$/.test(text))
      await say(
        env,
        'שלח ״לוק:״ ואחריו הבקשה. לדוגמה, לוק: ארוחת ערב חגיגית. יצירת שלושה לוקים כרוכה בתשלום.',
      );
    else
      await say(
        env,
        'אפשר לכתוב ״היום״, ״מזוודה״ או ״לוק:״ ואחריו בקשה ליצירה בתשלום.',
      );
    return json({ ok: true });
  } catch {
    await say(env, 'הפעולה לא הושלמה. בדוק את המצב לפני ניסיון נוסף.').catch(
      () => {},
    );
    return json({ ok: false, error: 'Update failed' }, 502);
  }
}

export { telegramUpdate };
