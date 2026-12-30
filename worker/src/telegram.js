import { json, requireValid } from './core.js';

// Private Telegram chat. No tokens, private update payloads or raw errors in logs.
export const uploadLedger = 'internal/telegram-uploads.json';
const site = 'https://hagayo.github.io/WARDROBELY/';
const todayButton = '👔 הלוקים של היום',
  newButton = '✨ לוק חדש',
  addButton = '📷 הוספת פריט',
  closetButton = '👕 הארון שלי',
  purchaseButton = '🛍️ כדאי לקנות?',
  inspireButton = '💡 השראה',
  suitcaseButton = '🧳 מזוודה';
const menu = {
  keyboard: [
    [todayButton, newButton],
    [closetButton, inspireButton],
    [suitcaseButton, purchaseButton],
  ],
  resize_keyboard: true,
  is_persistent: true,
};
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
const say = (env, text, reply_markup = menu) =>
  telegram(env, 'sendMessage', {
    chat_id: env.TELEGRAM_CHAT_ID,
    text,
    reply_markup,
  });
const button = (text, callback_data) => ({ text, callback_data });
const telegramPhotoMaxBytes = 10000000;
async function sendImage(env, key, caption, markup) {
  const file = await env.WARDROBE_BUCKET.get(key);
  if (!file) throw Error('Image missing');
  return sendJpeg(env, await file.arrayBuffer(), caption, markup);
}
export async function sendJpeg(env, bytes, caption, markup) {
  const data = new FormData();
  data.set('chat_id', env.TELEGRAM_CHAT_ID);
  const document = bytes.byteLength > telegramPhotoMaxBytes;
  data.set(
    document ? 'document' : 'photo',
    new Blob([bytes], { type: 'image/jpeg' }),
    'wardrobely.jpg',
  );
  data.set('caption', caption);
  data.set('reply_markup', JSON.stringify(markup));
  return telegram(env, document ? 'sendDocument' : 'sendPhoto', data);
}
const itemBytes = 12 * 1024 * 1024;
// Strip camera metadata (including location) from original JPEG documents.
// Preserve only the EXIF orientation field so upright phone images stay upright.
function orientation(segment) {
  if (
    segment.length < 14 ||
    segment[0] !== 69 ||
    segment[1] !== 120 ||
    segment[2] !== 105 ||
    segment[3] !== 102 ||
    segment[4] ||
    segment[5]
  )
    return 1;
  const view = new DataView(
    segment.buffer,
    segment.byteOffset + 6,
    segment.byteLength - 6,
  );
  const little = view.getUint16(0) === 0x4949;
  if (
    (!little && view.getUint16(0) !== 0x4d4d) ||
    view.getUint16(2, little) !== 42
  )
    return 1;
  const dir = view.getUint32(4, little);
  if (dir + 2 > view.byteLength) return 1;
  const fields = view.getUint16(dir, little);
  for (let i = 0; i < fields; i++) {
    const pos = dir + 2 + 12 * i;
    if (pos + 12 > view.byteLength) break;
    if (
      view.getUint16(pos, little) === 274 &&
      view.getUint16(pos + 2, little) === 3 &&
      view.getUint32(pos + 4, little) === 1
    ) {
      const value = view.getUint16(pos + 8, little);
      return value >= 1 && value <= 8 ? value : 1;
    }
  }
  return 1;
}
function orientationHeader(rotation) {
  // APP1 Exif, big-endian TIFF header, one SHORT field (orientation), no thumbnail.
  const header = new Uint8Array(36);
  header.set([0xff, 0xe1, 0, 34, 69, 120, 105, 102, 0, 0]);
  header.set([77, 77, 0, 42, 0, 0, 0, 8], 10);
  header.set([0, 1, 1, 18, 0, 3, 0, 0, 0, 1, 0, rotation], 18);
  return header;
}
function garmentFile(bytes, expected) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  requireValid(
    bytes.length > 10 &&
      view.getUint16(0) === 0xffd8 &&
      view.getUint16(bytes.length - 2) === 0xffd9,
    415,
  );
  let offset = 2,
    frame = false,
    rotation = 1;
  const parts = [bytes.subarray(0, 2)];
  let segments = 0;
  while (offset + 4 <= bytes.length) {
    requireValid(++segments <= 1024, 415);
    const start = offset;
    requireValid(bytes[offset++] === 255, 415);
    while (bytes[offset] === 255) offset++;
    requireValid(offset + 3 <= bytes.length, 415);
    const tag = bytes[offset++],
      len = view.getUint16(offset),
      end = offset + len;
    requireValid(len >= 2 && end <= bytes.length - 2, 415);
    if (tag === 0xda) {
      requireValid(frame && len >= 6 && end < bytes.length - 2, 415);
      if (rotation > 1) parts.splice(1, 0, orientationHeader(rotation));
      parts.push(bytes.subarray(start));
      return new File(parts, 'item.jpg', { type: 'image/jpeg' });
    }
    if ([0xc0, 0xc1, 0xc2].includes(tag)) {
      requireValid(len >= 11, 415);
      if (expected)
        requireValid(
          view.getUint16(offset + 3) === expected.height &&
            view.getUint16(offset + 5) === expected.width,
          415,
        );
      const pixels = view.getUint16(offset + 3) * view.getUint16(offset + 5);
      requireValid(pixels > 0 && pixels <= 32000000, 413);
      frame = true;
    }
    if (tag === 0xe1 && rotation === 1)
      rotation = orientation(bytes.subarray(offset + 2, end));
    // Keep JFIF, ICC and Adobe color information. Discard other APP and comment segments.
    if (
      tag !== 0xfe &&
      (tag < 0xe0 || tag > 0xef || [0xe0, 0xe2, 0xee].includes(tag))
    )
      parts.push(bytes.subarray(start, end));
    offset = end;
  }
  throw json({ error: 'Invalid JPEG' }, 415);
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

export {
  site,
  todayButton,
  botReady,
  bridgeReady,
  telegram,
  say,
  button,
  telegramPhotoMaxBytes,
  sendImage,
  itemBytes,
  garmentFile,
  downloadGarment,
  newButton,
  addButton,
  closetButton,
  suitcaseButton,
  purchaseButton,
  inspireButton,
};
