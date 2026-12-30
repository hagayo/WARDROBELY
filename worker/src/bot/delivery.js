import { telegramPhotoMaxBytes } from '../config/limits.js';
import { button } from './menu.js';
import { say } from './messages.js';
import { archiveKey, imageKey, validateBatch } from '../domain/wardrobe.js';
import { sendImage, telegram } from '../integrations/telegram.js';
import { changeRecords, readState, updateList } from '../repositories/state.js';
import { numberedPhoto } from '../services/album-photo.js';

async function lookState(bucket) {
  const [ratings, selections] = await Promise.all(
    ['ratings.json', 'selections.json'].map(async (key) => {
      const file = await bucket.get(key);
      const rows = file ? await file.json() : [];
      return Array.isArray(rows) ? rows : [];
    }),
  );
  return { ratings, selections };
}
function lookButtons(batch, n, { ratings, selections }) {
  const id = batch + ':' + n;
  const matches = (row) => row?.batch === batch && row.outfit === n;
  const rating = ratings.find(matches)?.rating;
  const selected = selections.some(matches);
  const scores = [1, 2, 3, 4, 5].map((score) => {
    const data = 'r:' + id + ':' + score;
    return score === rating
      ? { ...button('✓' + score, data), style: 'success' }
      : button(String(score), data);
  });
  const heart = selected
    ? { ...button('♥', 's:' + id), style: 'danger' }
    : button('♡', 's:' + id);
  return { inline_keyboard: [[...scores, heart]] };
}

// Only private Telegram message IDs can be used to clear an old heart.
// Remember recent copies, including those resent by the Today command.
// These references never go into public ratings, selections or the archive.
const feedbackLedger = 'internal/telegram-look-messages.json';
const albumMessageKey = (batch) => 'album:' + batch;
function albumButtons(entry, { selections }) {
  const selected = selections.find((row) => row.batch === entry.batch)?.outfit;
  return {
    inline_keyboard: [
      entry.outfits.map((n, i) => {
        const choice = button(
          (selected === n ? '♥ ' : '♡ ') + (i + 1),
          'a:' + entry.batch + ':' + n,
        );
        return selected === n ? { ...choice, style: 'danger' } : choice;
      }),
    ],
  };
}
async function rememberMessages(bucket, copies) {
  if (!copies.length) return {};
  let current;
  await changeRecords(bucket, feedbackLedger, (records, now) => {
    current = records;
    let changed = false;
    for (const [key, message] of copies) {
      if (!Number.isSafeInteger(message) || message <= 0) continue;
      const ids = records[key]?.ids || [];
      if (ids.includes(message)) continue;
      records[key] = {
        ids: [message, ...ids].slice(0, 4),
        expires: now + 90 * 24 * 60 * 60 * 1000,
      };
      changed = true;
    }
    return changed;
  });
  return current;
}
async function sendLookAlbum(env, entry, state) {
  const bucket = env.WARDROBE_BUCKET;
  const files = await Promise.all(
    entry.outfits.map((n) => bucket.get(imageKey(entry.batch, n))),
  );
  // Preserve the existing full-resolution/document path for unsupported files.
  if (files.some((file) => !file || file.size > telegramPhotoMaxBytes))
    return null;
  // A failure here happens before any Telegram send. Fall back to individual
  // photos with their own buttons rather than sending an ambiguous album.
  let numbered;
  try {
    numbered = await Promise.all(
      files.map((file, i) => numberedPhoto(env.WARDROBE_IMAGES, file, i)),
    );
    if (numbered.some((file) => file.size > telegramPhotoMaxBytes)) return null;
  } catch {
    console.warn('Album numbering unavailable', entry.batch);
    return null;
  }
  const data = new FormData();
  data.set('chat_id', env.TELEGRAM_CHAT_ID);
  const media = [];
  for (const [i, file] of numbered.entries()) {
    const name = 'photo' + (i + 1);
    data.set(name, file, name + '.jpg');
    media.push({
      type: 'photo',
      media: 'attach://' + name,
      caption: i + 1 + '. ' + entry.labels[i],
    });
  }
  data.set('media', JSON.stringify(media));
  const messages = await telegram(env, 'sendMediaGroup', data);
  if (!Array.isArray(messages) || messages.length !== files.length)
    throw Error('Unexpected Telegram album response');
  let selector;
  try {
    selector = await say(env, 'בחר לוק', albumButtons(entry, state));
  } catch {
    // The images are already sent. Never resend the album on selector failure.
    console.warn('Unsent album selector', entry.batch);
  }
  return { count: messages.length, selector };
}
async function deliver(env, entries) {
  let sent = 0;
  const copies = [];
  const state = await lookState(env.WARDROBE_BUCKET).catch(() => ({
    ratings: [],
    selections: [],
  }));
  for (const entry of entries) {
    if (entry.outfits.length >= 2 && entry.outfits.length <= 10) {
      try {
        const album = await sendLookAlbum(env, entry, state);
        if (album) {
          sent += album.count;
          if (album.selector?.message_id)
            copies.push([
              albumMessageKey(entry.batch),
              album.selector.message_id,
            ]);
          continue;
        }
      } catch {
        // A timeout might have delivered the album. Do not duplicate it.
        console.warn('Unconfirmed Telegram album', entry.batch);
        continue;
      }
    }
    for (const [i, n] of entry.outfits.entries()) {
      try {
        const message = await sendImage(
          env,
          imageKey(entry.batch, n),
          entry.outfits.length > 1
            ? i + 1 + '. ' + entry.labels[i]
            : entry.labels[i],
          lookButtons(entry.batch, n, state),
        );
        if (message?.message_id)
          copies.push([entry.batch + ':' + n, message.message_id]);
        sent++;
      } catch {
        console.warn('Unsent look', entry.batch, n);
      }
    }
  }
  await rememberMessages(env.WARDROBE_BUCKET, copies).catch(() =>
    console.warn('Telegram message references unavailable'),
  );
  return sent;
}
async function feedback(env, message, batch, n, score, ack, album = false) {
  const bucket = env.WARDROBE_BUCKET;
  const date = validateBatch(batch);
  const archive = (await readState(bucket, archiveKey)).value;
  const entry = archive.find((x) => x.batch === batch);
  if (!entry?.outfits.includes(n)) return ack('הלוק כבר לא בארכיון');
  const row = {
    date,
    batch,
    outfit: n,
    label: entry.labels[entry.outfits.indexOf(n)],
  };
  if (score) row.rating = score;
  let previous;
  await updateList(
    bucket,
    score ? 'ratings.json' : 'selections.json',
    (rows) => {
      if (!score) previous = rows.find((x) => x.date === date);
      return [
        ...rows.filter((x) =>
          score ? x?.batch !== batch || x.outfit !== n : x?.date !== date,
        ),
        row,
      ];
    },
  );
  await ack(score ? 'הדירוג נשמר ' + score + '/5' : 'נבחר ללבישה');
  const current = batch + ':' + n;
  const changed = [row];
  if (previous && (previous.batch !== batch || previous.outfit !== n))
    changed.push(previous);
  // A failure to refresh an old or deleted message must not undo the save.
  const messageKey = album ? albumMessageKey(batch) : current;
  const records = await rememberMessages(bucket, [[messageKey, message]]).catch(
    () => ({}),
  );
  const state = await lookState(bucket).catch(() => null);
  if (!state) return;
  const edits = new Map();
  for (const item of changed) {
    const key = item.batch + ':' + item.outfit;
    const buttons = lookButtons(item.batch, item.outfit, state);
    for (const id of records[key]?.ids || []) edits.set(id, buttons);
  }
  if (!score) {
    for (const changedBatch of new Set(changed.map((item) => item.batch))) {
      const group = archive.find((item) => item.batch === changedBatch);
      if (!group) continue;
      const buttons = albumButtons(group, state);
      for (const id of records[albumMessageKey(changedBatch)]?.ids || [])
        edits.set(id, buttons);
    }
  }
  edits.set(
    message,
    album ? albumButtons(entry, state) : lookButtons(batch, n, state),
  );
  await Promise.all(
    [...edits].map(([message_id, reply_markup]) =>
      telegram(env, 'editMessageReplyMarkup', {
        chat_id: env.TELEGRAM_CHAT_ID,
        message_id,
        reply_markup,
      }).catch(() => {}),
    ),
  );
}

export { deliver, feedback };
