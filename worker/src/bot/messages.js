import { mainMenu } from './menu.js';
import { telegram } from '../integrations/telegram.js';

const say = (env, text, reply_markup = mainMenu) =>
  telegram(env, 'sendMessage', {
    chat_id: env.TELEGRAM_CHAT_ID,
    text,
    reply_markup,
  });

export { say };

export const emptyKeyboard = { inline_keyboard: [] };

export function conversation(env, messageId) {
  const target = { chat_id: env.TELEGRAM_CHAT_ID, message_id: Number(messageId) };
  const reply = (text, markup = emptyKeyboard) => say(env, text, markup);
  const update = (text, reply_markup = emptyKeyboard) =>
    telegram(env, 'editMessageText', { ...target, text, reply_markup });
  const edit = (text, markup = emptyKeyboard) =>
    update(text, markup).catch(() => reply(text, markup));
  const status = text => update(text).catch(() => say(env, text));
  const buttons = reply_markup =>
    telegram(env, 'editMessageReplyMarkup', { ...target, reply_markup });
  return { reply, update, edit, status, buttons };
}
