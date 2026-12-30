import { catalogKey } from '../../domain/wardrobe.js';
import {
  extractPurchase,
  purchasedItem,
  replacePurchasePhoto,
  withPhotoLease,
} from './photo.js';
import { addItem } from '../../repositories/catalog.js';
import { describeReview, pathFor } from '../../repositories/purchases.js';
import { garmentKinds, garmentNames, readReviews } from '../../repositories/review-index.js';
import { readState } from '../../repositories/state.js';
import { cleanItemPhoto } from '../../services/item-photo.js';
import { requireValid } from '../../shared/http.js';

export async function buyReview(env, id, kind) {
  const bucket = env.WARDROBE_BUCKET;
  const { rows } = await readReviews(bucket);
  const entry = rows.find((row) => row.id === id);
  requireValid(entry && entry.original === pathFor(id, 'original'), 404);
  const current = describeReview(
    entry,
    (await readState(bucket, catalogKey)).value,
  );
  if (current.itemId) return current;
  requireValid(
    !kind || (!current.category && garmentKinds.includes(kind)),
    400,
  );
  const category = current.category || kind;
  requireValid(category, 422, 'Choose a category');
  const original = await bucket.get(entry.original);
  requireValid(original, 404);
  const source = new File([await original.arrayBuffer()], 'original.jpg', {
    type: 'image/jpeg',
  });
  const description = entry.tryon ? entry.garment : garmentNames[category];
  const commit = async (file, isolated = false) => {
    const receipt = await addItem(bucket, category, description, file, { purchaseId: id, isolated });
    return { ...current, category, ...receipt };
  };
  if (entry.wornByPerson !== true)
    return commit(await cleanItemPhoto(env.WARDROBE_IMAGES, source));
  return withPhotoLease(bucket, id, async catalog => {
    const latest = describeReview(entry, catalog);
    if (latest.itemId) return latest;
    return commit(await extractPurchase(env, source, category, description), true);
  });
}

export async function repairPurchase(env, id, confirmed) {
  const bucket = env.WARDROBE_BUCKET;
  return withPhotoLease(bucket, id, async catalog => {
    const { receipt, item } = purchasedItem(catalog, id);
    if (receipt.isolated) return 'done';
    if (!confirmed) return 'confirm';
    const entry = (await readReviews(bucket)).rows.find(x => x.id === id);
    const original = entry?.original === pathFor(id, 'original') && await bucket.get(entry.original);
    const source = original || await bucket.get(item.image);
    requireValid(source, 404);
    const file = new File([await source.arrayBuffer()], 'source.jpg', { type: 'image/jpeg' });
    const photo = await extractPurchase(env, file, receipt.category, item.description);
    await replacePurchasePhoto(bucket, id, item, photo);
    return 'updated';
  });
}
