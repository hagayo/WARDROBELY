import { analyzeImage, data, firstAnswer, photo, record, user, wardrobe } from '../../services/vision.js';
import { bodyPhoto, media } from '../../config/media.js';
import { categories } from '../../domain/wardrobe.js';
import { inspirationFitting, inspirationSelection } from '../../prompts/inspirations.js';
import { outfitFitting, outfitSelection } from '../../prompts/looks.js';
import { applyPersonalStyle } from '../../prompts/personal-style.js';
import { styleHints } from '../../repositories/personal-style.js';
import { renderPortrait } from '../../services/portrait.js';
import { requireValid } from '../../shared/http.js';
import { shortText } from '../../shared/values.js';

async function style(env, items, request, history, reference) {
  const ids = {
    type: 'array',
    items: { type: 'string', enum: items.map((x) => x.id) },
  };
  const look = record({ items: ids, label: { type: 'string' } });
  if (reference) {
    const coats = items.filter(x => x.category === 'coats').map(x => x.id);
    look.properties = {
      hasOuterwear: { type: 'boolean' },
      outerwearId: { type: 'string', enum: ['', ...coats] },
      ...look.properties,
      wearing: { type: 'string' },
    };
    look.required = Object.keys(look.properties);
  }
  const schema = record({ excluded: ids, looks: { type: 'array', items: look } });
  const hints = await styleHints(env.WARDROBE_BUCKET);
  const instructions = (reference ? inspirationSelection : outfitSelection) +
    (!reference && hints.personalStyle ? applyPersonalStyle : '');
  const input = user([
    data({ request, history, ...hints }),
    ...(reference ? [photo(reference)] : []),
    photo(bodyPhoto, 'low'),
    ...wardrobe(items),
  ]);
  const plan = firstAnswer(await analyzeImage(env, 'wardrobe', instructions, [input], schema));
  if (!Array.isArray(plan.looks) || plan.looks.length !== (reference ? 1 : 3))
    return null;
  if (reference) requireValid(plan.excluded.length === 0);
  const allowed = new Map(
    items.filter((x) => !plan.excluded.includes(x.id)).map((x) => [x.id, x]),
  );
  const styles = new Set();
  const needsShoes = [...allowed.values()].some((x) => x.category === 'shoes');
  if (reference) {
    const look = plan.looks[0];
    const coat = allowed.get(look.outerwearId);
    if (typeof look.hasOuterwear !== 'boolean' ||
        (look.hasOuterwear ? coat?.category !== 'coats' : look.outerwearId !== ''))
      return null;
    if (look.items.some(id => allowed.get(id)?.category === 'coats' && id !== look.outerwearId))
      return null;
    if (coat) look.items = [coat.id, ...look.items.filter(id => id !== coat.id)];
  }
  return plan.looks.map(({ items: chosen, label, wearing }) => {
    if (reference) requireValid(shortText(wearing));
    requireValid(
      shortText(label) &&
        chosen.length >= 2 &&
        chosen.length <= categories.size,
    );
    const pieces = chosen.map((id) => allowed.get(id));
    requireValid(pieces.every(Boolean));
    const cats = new Set(pieces.map((x) => x.category));
    requireValid(
      cats.size === pieces.length &&
        cats.has('pants') &&
        (cats.has('shirts') || cats.has('sweaters')) &&
        (!needsShoes || cats.has('shoes')),
    );
    const identity = pieces
      .filter((x) => !['shoes', 'accessories'].includes(x.category))
      .map((x) => x.id)
      .sort()
      .join('/');
    requireValid(!styles.has(identity));
    styles.add(identity);
    return { pieces, label, wearing };
  });
}
async function renderOutfit(env, look, reference) {
  return renderPortrait(
    env,
    reference ? [reference] : look.pieces.map((x) => media + x.image),
    reference ? inspirationFitting : outfitFitting(look.wearing) +
      (look.pieces[0]?.category === 'coats' && look.wearing
        ? ' Image 2 is mandatory outerwear. Show it clearly over the selected base layer, preserving the jacket color, details and opening.'
        : ''),
  );
}

export { style, renderOutfit };
