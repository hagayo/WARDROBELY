import { removeItem } from '../repositories/remove-item.js';
import { catalogKey, categories } from '../domain/wardrobe.js';
import { addItem } from '../repositories/catalog.js';
import { readState, saveState } from '../repositories/state.js';
import { cleanItemPhoto } from '../services/item-photo.js';
import { json, requireValid } from '../shared/http.js';
import { shortText } from '../shared/values.js';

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
  if (request.method === 'DELETE') return removeItem(bucket, id);
  const state = await readState(bucket, catalogKey);
  const { items } = state.value;
  const item = items.find((x) => x.id === id);
  requireValid(item, 404);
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

export { itemAction };
