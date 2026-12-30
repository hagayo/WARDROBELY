import { categories } from '../domain/wardrobe.js';
import { requireValid } from '../shared/http.js';

export const indexKey = 'purchases/index.json';
export const garmentKinds = [...categories.keys(), 'shorts'];
export const garmentNames = {
  shirts: 'חולצה',
  sweaters: 'סוודר',
  pants: 'מכנסיים ארוכים',
  shorts: 'מכנסיים קצרים',
  coats: 'מעיל',
  shoes: 'נעליים',
  accessories: 'אביזרים',
};

export async function readReviews(bucket) {
  const obj = await bucket.get(indexKey);
  const data = obj ? await obj.json() : [];
  // Read legacy arrays in place. An older Worker rejects the new envelope
  // instead of publishing private button state as a gallery after rollback.
  if (Array.isArray(data)) return { rows: data, etag: obj?.etag };
  requireValid(
    data?.version === 2 &&
      Array.isArray(data.favorites) &&
      Array.isArray(data.pending) &&
      data.favorites.every((x) => x?.liked === true) &&
      data.pending.every((x) => x?.liked !== true),
    503,
  );
  return { rows: [...data.favorites, ...data.pending], etag: obj.etag };
}

// Pre-6.2 reviews only contain a short garment name. Resolve known names
// locally and ask for a category only if the old entry is ambiguous.
export function reviewKind(entry) {
  if (garmentKinds.includes(entry.category)) return entry.category;
  const name = String(entry.garment || '').trim();
  const rules = [
    ['shorts', /^(?:(?:מכנס|ג[׳'’]?ינס).*קצר|שורט|shorts)/i],
    ['pants', /^(?:מכנס|ג[׳'’]?ינס|דגמ[ח״"]|טייץ|pants|trousers|jeans)/i],
    ['sweaters', /^(?:סוו?דר|סוו?טשירט|קפוצ|קרדיגן|סריג|hoodie|sweater)/i],
    ['coats', /^(?:מעיל|בלייזר|ז[׳'’]?קט|ג[׳'’]?קט|מקטורן|coat|jacket)/i],
    ['shirts', /^(?:חולצ|טי[ -]?שירט|גופי|פולו|shirt|t-shirt)/i],
    ['shoes', /^(?:נעל|מגפ|סנדל|סניקר|כפכ|shoes|sneakers)/i],
    ['accessories', /^(?:צעיף|כובע|חגור|עניב|משקפ|שעון|תיק|גרב|כפפ)/],
  ];
  return rules.find(([, pattern]) => pattern.test(name))?.[0];
}
