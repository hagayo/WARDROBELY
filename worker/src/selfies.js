import {
  catalogKey,
  changeRecords,
  digest,
  jpeg,
  localDate,
  readState,
  requireValid,
} from './core.js';
import {
  button,
  say,
  site,
  telegram,
  downloadGarment,
  uploadLedger as ledger,
} from './telegram.js';
import { claimBatch, monthlyRequestLimit } from './quota.js';
import { identify, isolate } from './selfie-models.js';
import { asDataUrl, media } from './models.js';
import { addItem } from './catalog.js';

const hash = (text) => digest(new TextEncoder().encode(text));
const go = (id, revision, action, label) =>
  button(label, 'sf:' + id + ':' + revision + ':' + action);
const closet = { text: 'לארון שלי', url: site + '?view=items' };
const message = (text, rows = []) => ({
  text,
  reply_markup: { inline_keyboard: rows },
});

export function selfieOffer(id) {
  return message(
    'הזיהוי ישלח את הסלפי לבינה של OpenAI להשוואה עם הארון וינצל בקשה אחת מהמכסה. הסלפי לא יפורסם. יצירת תמונות תדרוש אישור נפרד.',
    [[go(id, 0, 'scan', 'זיהוי בתשלום'), go(id, 0, 'cancel', 'ביטול')]],
  );
}

const canSelect = (p) =>
  ['new', 'possible'].includes(p.status) && !p.failed && !p.saved;
const pending = (row) =>
  row.pieces
    .filter((p) => canSelect(p) && p.selected && !p.preview)
    .slice(0, row.batchSize);
const approved = (row) =>
  row.pieces.filter((p) => p.preview && p.selected && !p.saved);
function menu(id, row, notice = '') {
  const pick = (op, text) => go(id, row.revision, op, text);
  const lines = [],
    buttons = [];
  for (const [i, p] of row.pieces.entries()) {
    if (canSelect(p)) {
      const prefix = p.preview ? 'מוכן' : p.match ? 'דומה לפריט בארון' : 'חדש';
      buttons.push([
        pick(
          't' + i,
          (p.selected ? '✅ ' : '▫️ ') +
            (i + 1) +
            '. ' +
            p.description +
            ' · ' +
            prefix,
        ),
        ...(p.match && !p.preview
          ? [{ text: 'להשוואה', url: media + p.matchImage }]
          : []),
      ]);
    } else {
      const reason = p.saved
        ? 'נשמר'
        : p.failed
          ? 'החילוץ נכשל'
          : p.status === 'existing'
            ? 'כבר בארון'
            : 'לא ברור מספיק';
      lines.push(p.description + ' · ' + reason);
    }
  }
  const batch = pending(row),
    ready = approved(row);
  if (batch.length)
    buttons.push([
      pick('render', 'יצירת תמונות בתשלום (' + batch.length + ')'),
    ]);
  if (ready.length)
    buttons.push([pick('save', 'פרסום בארון (' + ready.length + ')')]);
  if (buttons.length) buttons.push([pick('cancel', 'ביטול')]);
  else buttons.push([closet]);
  const hint = ready.length
    ? 'בדוק את התמונות והתיאורים. הסר סימון מתמונה שגויה או כזו שרואים בה אדם. הפריטים שתאשר יופיעו באתר הציבורי.'
    : row.pieces.some(canSelect)
      ? 'לחץ על פריט כדי לשנות את הבחירה.'
      : '';
  if (batch.length)
    lines.push(
      'בקשה אחת מהמכסה לכל תמונה. כעת ייווצרו תמונות לפריטים ' +
        batch.map((p) => row.pieces.indexOf(p) + 1).join(', ') +
        '.',
    );
  if (ready.length && batch.length)
    lines.push('פרסום יסיים את התהליך וישמור רק תמונות מוכנות ומסומנות.');
  return message([notice, hint, ...lines].filter(Boolean).join('\n'), buttons);
}

// A Telegram callback is not an authorization to skip a prior stage. Bind each
// action to the exact selection shown and consume it before any paid request.
function take(records, id, revision, op) {
  const row = records[id];
  if (row?.mode !== 'selfie' || row.revision !== revision || row.working)
    return null;
  if (op === 'cancel') {
    records[id] = { expires: row.expires };
    return { cancelled: true };
  }
  if (op === 'scan') {
    if (revision !== 0 || row.pieces) return null;
  } else {
    if (!row.pieces) return null;
    if (op.startsWith('t')) {
      const p = row.pieces[Number(op.slice(1))];
      if (!p || !canSelect(p)) return null;
      p.selected = !p.selected;
    } else if (op === 'render' ? !pending(row).length : !approved(row).length)
      return null;
  }
  row.revision++;
  row.working = true;
  return row;
}

async function snapshot(items, ownRefs = []) {
  return hash(
    JSON.stringify(
      items
        .filter((item) => !ownRefs.includes(item.uploadRef))
        .map(({ id, image, category, description, shorts }) => [
          id,
          image,
          category,
          description,
          shorts,
        ]),
    ),
  );
}

const limitMessage =
  'אין מספיק בקשות במכסה החודשית של ' + monthlyRequestLimit + '.';
async function scan(env, id, row) {
  const bucket = env.WARDROBE_BUCKET;
  const source = await jpeg(await downloadGarment(env, row.file));
  const {
    value: { items },
  } = await readState(bucket, catalogKey);
  row.snapshot = await snapshot(items);
  row.sourceHash = source.hash;
  // Bound simultaneous base64 bodies and leave time for the Telegram bridge.
  row.batchSize = Math.max(
    1,
    Math.min(4, Math.floor((8 * 1024 * 1024) / source.data.length)),
  );
  const claim = await claimBatch(
    bucket,
    ['selfie:' + id + ':scan'],
    localDate(),
  );
  if (claim !== 'ok')
    return message(claim === 'limit' ? limitMessage : 'הזיהוי כבר התבצע');
  row.pieces = await identify(env, source.data, items);
  if (!row.pieces.length)
    return message('לא זוהו פריטים. נסה צילום גוף ברור של אדם אחד.');
  return menu(id, row);
}

// Private document delivery preserves the exact JPEG the owner reviewed.
// Only its file reference and checksum enter the private, expiring ledger.
async function preview(env, sourceUrl, row, piece) {
  const file = await isolate(env, sourceUrl, piece);
  const { hash: checksum } = await jpeg(file);
  requireValid(checksum !== row.sourceHash);
  const form = new FormData();
  form.set('chat_id', env.TELEGRAM_CHAT_ID);
  form.set('document', file, 'item.jpg');
  form.set('caption', row.pieces.indexOf(piece) + 1 + '. ' + piece.description);
  const sent = await telegram(env, 'sendDocument', form);
  const ref = sent?.document?.file_id;
  requireValid(
    typeof ref === 'string' &&
      /^[A-Za-z0-9_=-]{1,512}$/.test(ref) &&
      ref !== row.file,
  );
  return { ref, checksum };
}

async function render(env, id, row) {
  const batch = pending(row);
  const source = await jpeg(await downloadGarment(env, row.file));
  requireValid(source.hash === row.sourceHash);
  const keys = batch.map(
    (p) => 'selfie:' + id + ':item:' + row.pieces.indexOf(p),
  );
  const claim = await claimBatch(env.WARDROBE_BUCKET, keys, localDate());
  if (claim !== 'ok')
    return menu(id, row, claim === 'limit' ? limitMessage : 'הבקשה כבר טופלה');
  const url = asDataUrl(source.data);
  const results = await Promise.allSettled(
    batch.map((p) => preview(env, url, row, p)),
  );
  const seen = new Set(row.pieces.map((p) => p.preview?.checksum));
  results.forEach((result, i) => {
    if (result.status === 'fulfilled' && !seen.has(result.value.checksum)) {
      batch[i].preview = result.value;
      seen.add(result.value.checksum);
    } else {
      batch[i].failed = true;
      batch[i].selected = false;
    }
  });
  return menu(id, row);
}

async function save(env, id, row, guard) {
  const bucket = env.WARDROBE_BUCKET;
  // Resolve only server-held Telegram references. Never accept a source photo
  // or category from callback data, even on a partial retry.
  for (const p of approved(row)) {
    try {
      const file = await downloadGarment(env, p.preview.ref);
      const image = await jpeg(file);
      requireValid(
        image.hash === p.preview.checksum && image.hash !== row.sourceHash,
      );
      const uploadId = 'selfie:' + id + ':' + row.pieces.indexOf(p);
      const response = await addItem(bucket, p.category, p.description, file, {
        uploadId,
        matchesSnapshot: guard,
      });
      const { id: itemId } = await response.json();
      const state = await readState(bucket, catalogKey);
      const item = state.value.items.find((x) => x.id === itemId);
      requireValid(
        item &&
          (await bucket.head(item.image))?.customMetadata?.sha256 ===
            image.hash,
      );
      p.saved = itemId;
      delete p.preview;
    } catch {
      // Keep the same preview and upload ID. A retry never regenerates a photo.
    }
  }
  const count = row.pieces.filter((p) => p.saved).length;
  if (approved(row).length)
    return menu(
      id,
      row,
      'נשמרו ' +
        count +
        ' פריטים. אפשר לנסות שוב לשמור את הנותרים ללא חיוב נוסף.',
    );
  return message('נשמרו בארון ' + count + ' פריטים ✓', [[closet]]);
}

export async function selfieAction(env, u, ack) {
  const match =
    /^sf:([0-9a-f]{24}):(\d{1,6}):(scan|cancel|render|save|t\d{1,2})$/.exec(
      u.data,
    );
  if (!match) return ack('פעולה לא תקינה');
  const [, id, revision, op] = match;
  const bucket = env.WARDROBE_BUCKET;
  const row = await changeRecords(bucket, ledger, (records) =>
    take(records, id, Number(revision), op),
  );
  if (!row) return ack('הבחירה השתנתה, בטיפול או פגה');
  await ack();
  const edit = (payload) =>
    telegram(env, 'editMessageText', {
      chat_id: env.TELEGRAM_CHAT_ID,
      message_id: Number(u.messageId),
      ...payload,
    }).catch(() => say(env, payload.text, payload.reply_markup));
  if (row.cancelled) return edit(message('הפעולה בוטלה'));
  let result;
  const paid = op === 'scan' || op === 'render';
  try {
    if (paid && !env.OPENAI_API_KEY) result = message('זיהוי מסלפי אינו מוגדר');
    else if (op.startsWith('t')) result = menu(id, row);
    else if (op === 'scan') {
      await edit(message('מזהה פריטים ומשווה לארון…'));
      result = await scan(env, id, row);
    } else {
      const refs = await Promise.all(
        row.pieces.map((_, i) => hash('retry:selfie:' + id + ':' + i)),
      );
      const guard = async (items) =>
        (await snapshot(items, refs)) === row.snapshot;
      if (!(await guard((await readState(bucket, catalogKey)).value.items))) {
        result = message(
          'הארון השתנה מאז הזיהוי. כדי למנוע כפילויות, בדוק את הארון לפני זיהוי חדש.',
          [[closet]],
        );
      } else if (op === 'render') {
        await edit(message('תמונות הפריטים לבדיקה לפני פרסום'));
        result = await render(env, id, row);
      } else result = await save(env, id, row, guard);
    }
  } catch {
    result = message(
      'הפעולה לא הושלמה. לא תתבצע בקשה חוזרת אוטומטית. בדוק את הארון לפני ניסיון נוסף.',
      [[closet]],
    );
  }
  const active = result.reply_markup.inline_keyboard
    .flat()
    .some((b) => b.callback_data);
  const current = await changeRecords(bucket, ledger, (records) => {
    if (records[id]?.revision !== row.revision || !records[id].working)
      return null;
    records[id] = active
      ? { ...row, working: false }
      : { expires: row.expires };
    return true;
  });
  if (!current) return;
  if (op === 'render' && row.pieces.some((p) => p.preview))
    return say(env, result.text, result.reply_markup).catch(() => edit(result));
  return edit(result);
}
