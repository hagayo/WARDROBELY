import { catalogKey } from '../../domain/wardrobe.js';
import {
  changeRecords,
  createImage,
  readState,
  saveState,
} from '../../repositories/state.js';
import { asDataUrl } from '../../services/image-data.js';
import { isolate } from '../../services/isolate.js';
import { jpeg } from '../../services/jpeg.js';
import { claimPaid } from '../../services/quota.js';
import { requireValid } from '../../shared/http.js';
import { localDate } from '../../shared/values.js';

const locks = 'internal/purchase-photo-locks.json';

// Serialize Telegram and website clicks before incurring a charge. Recheck
// the receipt after acquiring the lease in case another request just finished.
export async function withPhotoLease(bucket, id, run) {
  const owner = crypto.randomUUID();
  const held = await changeRecords(bucket, locks, (rows, now) => {
    if (rows[id]) return null;
    rows[id] = { owner, expires: now + 6 * 60000 };
    return true;
  });
  requireValid(held, 409, 'Purchase already processing');
  try {
    return await run((await readState(bucket, catalogKey)).value);
  } finally {
    await changeRecords(bucket, locks, rows => {
      if (rows[id]?.owner !== owner) return null;
      delete rows[id];
      return true;
    }).catch(() => console.warn('Purchase lease release failed'));
  }
}

export async function extractPurchase(env, source, category, description) {
  requireValid(env.OPENAI_API_KEY, 503);
  const original = await jpeg(source);
  const slot = await claimPaid(env.WARDROBE_BUCKET, 'isolate:' + crypto.randomUUID(), localDate());
  requireValid(slot === 'ok', 429, 'Monthly limit');
  try {
    const file = await isolate(env, asDataUrl(original.data), { category, description });
    requireValid((await jpeg(file)).hash !== original.hash);
    return file;
  } catch {
    // Never fall back to publishing the person when extraction fails.
    requireValid(false, 424, 'Garment extraction failed');
  }
}

export function purchasedItem(catalog, id) {
  const receipt = catalog.purchaseReceipts?.[id];
  const item = catalog.items.find(x => x.id === receipt?.itemId);
  requireValid(receipt && item, 404);
  return { receipt, item };
}

// Swap only the photo pointer. A concurrent removal must never recreate an item.
export async function replacePurchasePhoto(bucket, id, item, file) {
  const next = 'wardrobe/' + item.category + '/' + item.id + '-' + crypto.randomUUID() + '.jpg';
  await createImage(bucket, next, await jpeg(file), false);
  for (let attempt = 0; attempt < 6; attempt++) {
    const state = await readState(bucket, catalogKey);
    const receipt = state.value.purchaseReceipts?.[id];
    const live = state.value.items.find(x => x.id === item.id);
    if (!live || receipt?.itemId !== item.id || live.image !== item.image || receipt.isolated) break;
    live.image = next;
    receipt.isolated = true;
    try {
      await saveState(bucket, catalogKey, state);
    } catch (error) {
      if (error.status === 409) continue;
      throw error;
    }
    // Keep the original purchase photo under purchases/ for the liked gallery.
    if (!state.value.items.some(x => x.image === item.image))
      await bucket.delete(item.image).catch(() => console.warn('Old closet photo cleanup failed'));
    return;
  }
  await bucket.delete(next);
  requireValid(false, 409);
}
