import { catalogKey, categories } from '../domain/wardrobe.js';
import { readState } from './state.js';
import { requireValid } from '../shared/http.js';

async function verifyItems(bucket, catalog, plan) {
  const latest = await readState(bucket, catalogKey);
  if (latest.etag !== catalog.etag) {
    requireValid(
      plan.every((look) =>
        look.pieces.every((x) =>
          latest.value.items.some(
            (y) => y.id === x.id && y.available === true && y.image === x.image,
          ),
        ),
      ),
    );
  }
}
export function isWardrobeItem({ category, image }) {
  return categories.has(category) && /^wardrobe\/[a-z]+\/[a-zA-Z0-9_-]+\.jpg$/.test(image);
}

function availableItems(catalog) {
  return catalog.value.items.filter(item => item.available === true && isWardrobeItem(item));
}

export function canBuildLook(items) {
  return items.some(x => x.category === 'pants') &&
    items.some(x => ['shirts', 'sweaters'].includes(x.category));
}

export { verifyItems, availableItems };
