import { requireValid } from '../shared/http.js';

const catalogKey = 'wardrobe/catalog.json',
  archiveKey = 'archive/index.json';
const categories = new Map(
  Object.entries({
    shirts: 'shirt',
    pants: 'pants',
    coats: 'coat',
    sweaters: 'sweater',
    shoes: 'shoes',
    accessories: 'accessory',
  }),
);

const batchPattern = /^\d{4}-\d{2}-\d{2}-(?!00)\d{2}$/;
function validateBatch(batch) {
  requireValid(typeof batch === 'string' && batchPattern.test(batch));
  const date = batch.slice(0, 10);
  requireValid(new Date(date).toJSON()?.slice(0, 10) === date);
  return date;
}
const imageKey = (batch, n) => 'archive/' + batch + '/outfit-' + n + '.jpg';

export { catalogKey, archiveKey, categories, batchPattern, validateBatch, imageKey };
