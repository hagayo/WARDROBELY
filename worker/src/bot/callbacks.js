import { removeItem } from '../repositories/remove-item.js';
import { critiqueAction } from './critique.js';
import { feedback } from './delivery.js';
import { addButton, button, closetButton, site } from './menu.js';
import { say } from './messages.js';
import { clearPhotoRequest, requestPhoto } from './photo-request.js';
import { purchaseGarment, repairGarment, reviewHeart } from './purchases.js';
import { selfieAction } from './selfies.js';
import { showStyle, styleAction } from './style.js';
import { acceptUpload } from './uploads.js';
import { catalogKey } from '../domain/wardrobe.js';
import { sendImage, telegram } from '../integrations/telegram.js';
import { readState } from '../repositories/state.js';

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
  await removeItem(bucket, id);
  await change([]).catch(() => {});
  return say(env, 'הפריט הוסר מהארון');
}

export { action, closet };
