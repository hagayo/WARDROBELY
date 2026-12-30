import { monthlyRequestLimit } from '../../config/limits.js';
import { catalogKey } from '../../domain/wardrobe.js';
import { identify } from './identify.js';
import { approved, pending, snapshot } from './selection.js';
import { addItem } from '../../repositories/catalog.js';
import { readState } from '../../repositories/state.js';
import { asDataUrl } from '../../services/image-data.js';
import { isolate } from '../../services/isolate.js';
import { jpeg } from '../../services/jpeg.js';
import { claimBatch } from '../../services/quota.js';
import { requireValid } from '../../shared/http.js';
import { localDate } from '../../shared/values.js';

const limitMessage =
  'אין מספיק בקשות במכסה החודשית של ' + monthlyRequestLimit + '.';
async function scan(env, id, row, { downloadGarment, menu, message }) {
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
async function preview(env, sourceUrl, row, piece, sendPreview) {
  const file = await isolate(env, sourceUrl, piece);
  const { hash: checksum } = await jpeg(file);
  requireValid(checksum !== row.sourceHash);
  const ref = await sendPreview(env, file, row, piece);
  requireValid(
    typeof ref === 'string' &&
      /^[A-Za-z0-9_=-]{1,512}$/.test(ref) &&
      ref !== row.file,
  );
  return { ref, checksum };
}

async function render(env, id, row, { downloadGarment, menu, sendPreview }) {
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
    batch.map((p) => preview(env, url, row, p, sendPreview)),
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

async function save(env, id, row, guard, { downloadGarment, menu, message, selfieCloset }) {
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
  return message('נשמרו בארון ' + count + ' פריטים ✓', [[selfieCloset]]);
}

export { scan, render, save };
