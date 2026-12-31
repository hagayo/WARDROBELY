import { analyzeImage, firstAnswer, photo, record, user, wardrobe } from '../../services/vision.js';
import { isWardrobeItem } from '../../repositories/wardrobe.js';
import { identifyClothes } from '../../prompts/selfies.js';
import { garmentKinds } from '../../repositories/review-index.js';
import { asDataUrl } from '../../services/image-data.js';
import { requireValid } from '../../shared/http.js';
import { shortText } from '../../shared/values.js';

const fields = {
  category: { type: 'string', enum: garmentKinds },
  description: { type: 'string' },
  status: { type: 'string', enum: ['new', 'existing', 'possible', 'unclear'] },
  match: { type: 'string' },
};
const schema = record({ items: { type: 'array', maxItems: 12, items: record(fields) } });

export async function identify(env, source, items) {
  for (const item of items) requireValid(isWardrobeItem(item));
  const input = user([photo(asDataUrl(source)), ...wardrobe(items)]);
  const { items: pieces } = firstAnswer(
    await analyzeImage(env, 'selfie_items', identifyClothes, [input], schema),
  );
  requireValid(Array.isArray(pieces) && pieces.length <= 12);
  const seen = new Set();
  const rows = [];
  for (const { category, description, status, match } of pieces) {
    requireValid(
      garmentKinds.includes(category) &&
        fields.status.enum.includes(status) &&
        shortText(description) &&
        description.length <= 64 &&
        /[א-ת]/u.test(description) &&
        !/[\p{Cc}\p{Cf}@:<>/]/u.test(description),
    );
    const known = status === 'existing' || status === 'possible';
    const reference = known ? items.find((item) => item.id === match) : null;
    requireValid(known ? Boolean(reference) : match === '');
    const key = known
      ? 'match:' + match
      : category +
        ':' +
        description
          .normalize('NFKC')
          .replace(/[\p{P}\s]/gu, '')
          .toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    rows.push({
      category,
      description: description.trim(),
      status,
      match,
      matchImage: reference?.image,
      selected: status === 'new',
    });
  }
  return rows;
}
