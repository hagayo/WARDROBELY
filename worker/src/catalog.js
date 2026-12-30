import {
  catalogKey,
  categories,
  json,
  requireValid,
  shortText,
  digest,
  readState,
  saveState,
  jpeg,
  createImage,
} from './core.js';
import { cleanItemPhoto } from './item-photo.js';
import { readReviews } from './review-index.js';
import { ticketLifetime } from './grants.js';

// Bootstrap from the existing catalog. Legacy UUIDs and Telegram hashes
// are not sequence numbers. A deleted ID must never become a new button target.
function lastItemNumber(catalog, category) {
  const prefix = categories.get(category);
  const pattern = new RegExp('^' + prefix + '-([0-9]{1,15})$');
  let last = catalog.retiredThrough?.[category] ?? 0;
  requireValid(Number.isSafeInteger(last) && last >= 0, 503, 'Invalid counter');
  for (const item of catalog.items) {
    const match = pattern.exec(item.id);
    if (match) last = Math.max(last, Number(match[1]));
  }
  return last;
}

async function addItem(
  bucket,
  kind,
  description,
  file,
  { uploadId, grant, purchaseId, isolated, matchesSnapshot } = {},
) {
  const category = kind === 'shorts' ? 'pants' : kind;
  requireValid(categories.has(category));
  description = description || kind;
  requireValid(shortText(description));
  const image = await jpeg(file);
  if (grant) {
    const input = [kind, description, image.hash].join('\n');
    const expected = 'item-' + (await digest(new TextEncoder().encode(input)));
    requireValid(grant.scope === expected, 403, 'Item does not match grant');
    // Replays and parallel imports of identical JPEGs share a single claim.
    uploadId = 'image:' + image.hash;
  }
  const prefix = categories.get(category);
  // Keep retries independent of the public item ID. Never store a callback
  // token, Telegram file ID or message ID in the public catalog.
  const uploadRef = uploadId
    ? await digest(new TextEncoder().encode('retry:' + uploadId))
    : undefined;
  let number = 0,
    pending;
  for (let attempt = 0; attempt < 10; attempt++) {
    const state = await readState(bucket, catalogKey);
    const catalog = state.value;
    requireValid(Array.isArray(catalog.items), 503, 'Invalid catalog');
    if (purchaseId) {
      // Store the receipt in the SAME conditional write as the item. A retry
      // after deletion must never bring an old purchase back into the closet.
      const existing = catalog.purchaseReceipts?.[purchaseId];
      if (existing) {
        if (pending && pending.id !== existing.itemId)
          await bucket.delete(pending.image);
        return existing;
      }
      const { rows } = await readReviews(bucket);
      const active = new Set(rows.map((row) => row.id));
      if (!active.has(purchaseId)) {
        if (pending) await bucket.delete(pending.image);
        throw json({ error: 'Review expired' }, 404);
      }
      catalog.purchaseReceipts ??= {};
      for (const id of Object.keys(catalog.purchaseReceipts))
        if (!active.has(id)) delete catalog.purchaseReceipts[id];
    }
    if (grant && grant.expires <= (catalog.revokedItemGrantsThrough ?? 0)) {
      if (pending) await bucket.delete(pending.image);
      throw json({ error: 'Catalog deletion. Recheck and renew grant.' }, 409);
    }
    if (uploadRef) {
      const existing = catalog.items.find(
        (x) => x.uploadRef === uploadRef || x.id === prefix + '-' + uploadId,
      );
      if (existing) {
        if (pending && pending.image !== existing.image)
          await bucket.delete(pending.image);
        if (grant) return json({ id: existing.id, created: false });
        return json({ id: existing.id, catalog }, 201);
      }
    }
    // Repeat on every conditional-write retry. Another import may have added
    // a visual match since the owner reviewed the selfie.
    if (matchesSnapshot && !(await matchesSnapshot(catalog.items))) {
      if (pending) await bucket.delete(pending.image);
      throw json({ error: 'Closet changed' }, 409);
    }
    const last = lastItemNumber(catalog, category);
    // A delayed create can race an entire add/delete cycle. On a CAS retry,
    // discard that stale claim instead of reviving a retired button target.
    if (pending && number <= (catalog.retiredThrough?.[category] ?? 0)) {
      await bucket.delete(pending.image);
      pending = undefined;
    }
    if (!pending) {
      number = Math.max(last, number) + 1;
      const id = prefix + '-' + String(number).padStart(3, '0');
      const key = 'wardrobe/' + category + '/' + id + '.jpg';
      if (catalog.items.some((x) => x.image === key)) continue;
      // Claim a filename with a create-only write. Even identical photos
      // from different requests must not share the same object.
      try {
        await createImage(bucket, key, image, false);
      } catch (error) {
        if (error.status === 409) continue;
        throw error;
      }
      pending = {
        id,
        category,
        description,
        available: true,
        image: key,
        shorts: kind === 'shorts',
        uploadRef,
      };
    }
    // Keep our claim across unrelated conditional-write conflicts.
    catalog.items.push(pending);
    if (purchaseId)
      catalog.purchaseReceipts[purchaseId] = {
        itemId: pending.id,
        ...(isolated ? { isolated: true } : {}),
        category: kind,
        purchasedAt: new Date().toISOString(),
      };
    try {
      await saveState(bucket, catalogKey, state);
      if (purchaseId) return catalog.purchaseReceipts[purchaseId];
      if (grant) return json({ id: pending.id, created: true }, 201);
      return json({ id: pending.id, catalog }, 201);
    } catch (error) {
      // An ambiguous network failure may follow a successful index write.
      if (error.status !== 409) throw error;
    }
  }
  if (pending) await bucket.delete(pending.image);
  throw json({ error: 'Catalog busy. Retry upload.' }, 409);
}

async function itemAction(request, bucket, id, grant, images) {
  if (!id) {
    const form = await request.formData();
    if (grant) {
      requireValid(
        [...form.keys()].length === 3 &&
          shortText(form.get('description')) &&
          form.has('category') &&
          form.has('image'),
      );
    }
    const kind = form.get('category');
    requireValid(kind === 'shorts' || categories.has(kind));
    // Signed imports commit to the exact already-cleaned bytes. The admin
    // browser also supplies its white-background preview, adjusted by hand.
    const original = form.get('image');
    const file =
      grant || form.get('background') === 'white'
        ? original
        : await cleanItemPhoto(images, original);
    return addItem(bucket, kind, form.get('description'), file, { grant });
  }
  const state = await readState(bucket, catalogKey);
  const { items } = state.value;
  const item = items.find((x) => x.id === id);
  requireValid(item, 404);
  if (request.method === 'DELETE') {
    // Do not let an outstanding import ticket recreate a deleted item.
    state.value.revokedItemGrantsThrough = Date.now() + ticketLifetime;
    state.value.retiredThrough ??= {};
    state.value.retiredThrough[item.category] = lastItemNumber(
      state.value,
      item.category,
    );
    state.value.items = items.filter((x) => x !== item);
    await saveState(bucket, catalogKey, state);
    await bucket.delete(item.image);
    return json({ removed: id });
  }
  const patch = await request.json();
  requireValid(
    patch &&
      Object.keys(patch).length > 0 &&
      Object.keys(patch).every((k) =>
        k === 'available'
          ? typeof patch[k] === 'boolean'
          : k === 'description' && shortText(patch[k]),
      ),
  );
  Object.assign(item, patch);
  await saveState(bucket, catalogKey, state);
  return json(item);
}

export { addItem, itemAction };
