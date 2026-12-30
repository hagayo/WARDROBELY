import { ticketLifetime } from '../config/limits.js';
import { catalogKey } from '../domain/wardrobe.js';
import { json, requireValid } from '../shared/http.js';
import { lastItemNumber } from './catalog.js';
import { readState, saveState } from './state.js';

export async function removeItem(bucket, id) {
  const state = await readState(bucket, catalogKey);
  const { items } = state.value;
  const item = items.find((x) => x.id === id);
  requireValid(item, 404);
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
