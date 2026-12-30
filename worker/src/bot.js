import { acceptOccasion, critiqueAction } from './critique-bot.js';
import { reviewHeart, openReviews, purchaseGarment, repairGarment } from './purchase-bot.js';
import { catalogKey, json, readState, localDate, archiveKey } from './core.js';
import { itemAction } from './catalog.js';
import {
  site,
  todayButton,
  telegram,
  say,
  button,
  sendImage,
  newButton,
  addButton,
  closetButton,
  suitcaseButton,
  purchaseButton,
  inspireButton,
} from './telegram.js';
import { deliver, feedback } from './delivery.js';
import {
  requestPhoto,
  clearPhotoRequest,
  offerUpload,
  acceptUpload,
} from './uploads.js';
import { selfieAction } from './selfies.js';
import { showStyle, styleAction } from './style-bot.js';
import { newLooks } from './looks.js';

async function closet(env, page = 0, edit) {
  const { items } = (await readState(env.WARDROBE_BUCKET, catalogKey)).value;
  const rows = items
    .slice(page * 7, page * 7 + 7)
    .map((x) => [button(x.description.slice(0, 52), 'i:' + x.id)]);
  const nav = [];
  if (page > 0) nav.push(button('הקודם', 'p:' + (page - 1)));
  if (items.length > page * 7 + 7) nav.push(button('הבא', 'p:' + (page + 1)));
  if (nav.length) rows.push(nav);
  rows.push([
    button(addButton, 'closet:add'),
    { text: closetButton, url: site + '?view=items' },
  ]);
  rows.push([button('הוספת פריטים מסלפי', 'closet:selfie')]);
  rows.push([button('אבחון צבעים וסטייל', 'closet:style')]);
  rows.push([button('איך אני נראה?', 'closet:critique')]);
  const text = items.length ? 'בחר פריט לצפייה או להסרה' : 'הארון ריק',
    reply_markup = { inline_keyboard: rows };
  if (edit)
    return telegram(env, 'editMessageText', {
      chat_id: env.TELEGRAM_CHAT_ID,
      message_id: Number(edit),
      text,
      reply_markup,
    });
  return say(env, text, reply_markup);
}
async function action(env, u) {
  const bucket = env.WARDROBE_BUCKET;
  const ack = (text) =>
    telegram(env, 'answerCallbackQuery', {
      callback_query_id: u.callback,
      text,
    }).catch(() => {});
  if (u.data === 'closet:critique') {
    await ack();
    return requestPhoto(env, 'critique', u.update);
  }
  const critique = /^fit:([a-f0-9]{24}):(skip|cancel|review|upgrade)$/.exec(
    u.data,
  );
  if (critique) return critiqueAction(env, u, critique[1], critique[2], ack);
  if (u.data === 'closet:style' || u.data === 'style:new') {
    await ack();
    if (u.data === 'closet:style' && (await showStyle(env))) return;
    return requestPhoto(env, 'style', u.update);
  }
  const style = /^style:([a-f0-9]{24}):(run|cancel)$/.exec(u.data);
  if (style) return styleAction(env, u, style[1], style[2], ack);
  if (u.data === 'closet:selfie') {
    await ack();
    return requestPhoto(env, 'selfie', u.update);
  }
  if (u.data?.startsWith('sf:')) return selfieAction(env, u, ack);
  if (u.data === 'closet:add') {
    await ack();
    return requestPhoto(env, 'item', u.update);
  }
  const stop = /^stop:(\d{1,16})$/.exec(u.data);
  if (stop) {
    const cancelled = await clearPhotoRequest(env, stop[1]);
    return ack(cancelled ? 'בוטל' : 'הבקשה כבר הסתיימה');
  }
  const repair = /^(bought|isolate):([a-f0-9]{24})$/.exec(u.data);
  if (repair) return repairGarment(env, u, repair[2], repair[1] === 'isolate', ack);
  const buy = /^buy:([a-f0-9]{24})(?::([a-z]+))?$/.exec(u.data);
  if (buy) return purchaseGarment(env, u, buy[1], buy[2], ack);
  const heart = /^heart:([a-f0-9]{24}):([01])$/.exec(u.data);
  if (heart) return reviewHeart(env, u, heart[1], heart[2] === '1', ack);
  const add = /^add:([a-f0-9]{24}):([a-z]+)$/.exec(u.data);
  if (add) return acceptUpload(env, u, add[1], add[2], ack);
  const m =
    /^(?:r:(\d{4}-\d{2}-\d{2}-\d{2}):([1-3]):([1-5])|[sa]:(\d{4}-\d{2}-\d{2}-\d{2}):([1-3]))$/.exec(
      u.data,
    );
  if (m)
    return feedback(
      env,
      Number(u.messageId),
      m[1] || m[4],
      Number(m[2] || m[5]),
      Number(m[3] || 0),
      ack,
      u.data.startsWith('a:'),
    );
  await ack();
  if (/^p:\d{1,4}$/.test(u.data))
    return closet(env, Number(u.data.slice(2)), u.messageId);
  const match = /^(i|remove|yes|cancel):([a-z0-9-]{1,52})$/.exec(u.data);
  if (!match) return;
  const [, op, id] = match;
  const item = (await readState(bucket, catalogKey)).value.items.find(
    (x) => x.id === id,
  );
  if (!item) return say(env, 'הפריט כבר לא בארון');
  const change = (inline_keyboard) =>
    telegram(env, 'editMessageReplyMarkup', {
      chat_id: env.TELEGRAM_CHAT_ID,
      message_id: Number(u.messageId),
      reply_markup: { inline_keyboard },
    });
  const remove = [[button('הסרה מהארון', 'remove:' + id)]];
  if (op === 'i')
    return sendImage(env, item.image, item.description, {
      inline_keyboard: remove,
    });
  if (op === 'cancel') return change(remove);
  if (op === 'remove')
    return change([
      [
        button('כן, למחוק לצמיתות', 'yes:' + id),
        button('ביטול', 'cancel:' + id),
      ],
    ]);
  await itemAction({ method: 'DELETE' }, bucket, id);
  await change([]).catch(() => {});
  return say(env, 'הפריט הוסר מהארון');
}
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
      await newLooks(env, u.update, text.replace(/^לוק\s*:\s*/u, ''));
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
