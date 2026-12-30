import { mainMenu } from './menu.js';
import { telegram } from '../integrations/telegram.js';

const say = (env, text, reply_markup = mainMenu) =>
  telegram(env, 'sendMessage', {
    chat_id: env.TELEGRAM_CHAT_ID,
    text,
    reply_markup,
  });

export { say };
