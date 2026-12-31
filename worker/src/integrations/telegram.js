import { telegramPhotoMaxBytes, itemBytes } from '../config/limits.js';
import { garmentFile } from '../services/garment-file.js';
import { requireValid } from '../shared/http.js';

// Private Telegram chat. No tokens, private update payloads or raw errors in logs.

function botReady(env) {
  return (
    /^[1-9]\d{4,15}:[A-Za-z0-9_-]{25,}$/.test(env.TELEGRAM_BOT_TOKEN) &&
    /^[1-9]\d{0,15}$/.test(env.TELEGRAM_CHAT_ID)
  );
}
function bridgeReady(env) {
  return (
    env.TELEGRAM_MAKE_TOKEN?.length >= 32 &&
    ![
      env.LOOK_PUBLISH_TOKEN,
      env.WARDROBE_ADMIN_TOKEN,
      env.TELEGRAM_BOT_TOKEN,
      env.OPENAI_API_KEY,
    ].includes(env.TELEGRAM_MAKE_TOKEN)
  );
}
async function telegram(env, method, body, retry = true) {
  const multipart = body instanceof FormData;
  const response = await fetch(
    'https://api.telegram.org/bot' + env.TELEGRAM_BOT_TOKEN + '/' + method,
    {
      method: 'POST',
      redirect: 'manual',
      signal: AbortSignal.timeout(15000),
      headers: multipart ? {} : { 'Content-Type': 'application/json' },
      body: multipart ? body : JSON.stringify(body),
    },
  );
  const result = await response.json();
  const delay = result.parameters?.retry_after;
  if (
    retry &&
    response.status === 429 &&
    Number.isInteger(delay) &&
    delay > 0 &&
    delay <= 8
  ) {
    await new Promise((resolve) => setTimeout(resolve, delay * 1000));
    return telegram(env, method, body, false);
  }
  if (!response.ok || !result.ok) throw Error('Telegram unavailable');
  return result.result;
}

async function sendImage(env, key, caption, markup) {
  const file = await env.WARDROBE_BUCKET.get(key);
  if (!file) throw Error('Image missing');
  return sendJpeg(env, await file.arrayBuffer(), caption, markup);
}
export function sendJpeg(env, bytes, caption, markup) {
  const image = new Blob([bytes], { type: 'image/jpeg' });
  return sendMedia(env, image, 'wardrobely.jpg', caption, { markup });
}

export async function sendMedia(env, image, name, caption, { markup, asFile = false } = {}) {
  const document = asFile || image.size > telegramPhotoMaxBytes;
  const data = new FormData();
  data.set('chat_id', env.TELEGRAM_CHAT_ID);
  data.set(document ? 'document' : 'photo', image, name);
  data.set('caption', caption);
  if (markup !== undefined) data.set('reply_markup', JSON.stringify(markup));
  return telegram(env, document ? 'sendDocument' : 'sendPhoto', data);
}

async function downloadGarment(env, file) {
  const info = await telegram(env, 'getFile', { file_id: file });
  requireValid(
    info.file_size === undefined || info.file_size <= itemBytes,
    413,
  );
  requireValid(
    typeof info.file_path === 'string' &&
      /^(?:[A-Za-z0-9_-]+\/)*[A-Za-z0-9_-]+(?:\.[A-Za-z0-9]+)?$/.test(
        info.file_path,
      ),
    415,
  );
  const response = await fetch(
    'https://api.telegram.org/file/bot' +
      env.TELEGRAM_BOT_TOKEN +
      '/' +
      info.file_path,
    { redirect: 'manual', signal: AbortSignal.timeout(25000) },
  );
  if (!response.ok || !response.body) throw Error('Telegram download failed');
  requireValid(
    Number(response.headers.get('content-length')) <= itemBytes,
    413,
  );
  const chunks = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.byteLength;
    requireValid(size <= itemBytes, 413);
    chunks.push(chunk);
  }
  const data = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    data.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return garmentFile(data);
}

export { telegram, botReady, bridgeReady, sendImage, downloadGarment };
