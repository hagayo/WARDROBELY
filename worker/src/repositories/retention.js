import { archiveKey, batchPattern, imageKey, validateBatch } from '../domain/wardrobe.js';
import { readState, saveState, updateList } from './state.js';
import { requireValid } from '../shared/http.js';

function monthsBefore(date, n) {
  const d = new Date(date + 'T00:00:00Z'),
    day = d.getUTCDate();
  d.setUTCMonth(d.getUTCMonth() - n + 1, 0);
  d.setUTCDate(Math.min(day, d.getUTCDate()));
  return d.toISOString().slice(0, 10);
}
// Calendar boundaries, triggered only after a successful publication.
// Remove references before deleting R2 objects. Keep ratings and preferences.
async function expireLooks(bucket, date) {
  const recent = monthsBefore(date, 3),
    oldest = monthsBefore(date, 18);
  const state = await readState(bucket, archiveKey);
  if (!state.value.some((row) => row.date < recent)) return;
  const { value: chosen } = await readState(bucket, 'selections.json');
  requireValid(
    Array.isArray(chosen) &&
      chosen.every(
        (x) =>
          x &&
          batchPattern.test(x.batch) &&
          x.date === x.batch.slice(0, 10) &&
          Number.isInteger(x.outfit),
      ),
  );
  const remove = [],
    keep = [];
  for (const entry of state.value) {
    if (entry.date >= recent) {
      keep.push(entry);
      continue;
    }
    requireValid(
      validateBatch(entry.batch) === entry.date && entry.format === 'jpg',
    );
    const selected = chosen.find((x) => x.batch === entry.batch);
    const i =
      entry.date < oldest ? -1 : entry.outfits.indexOf(selected?.outfit);
    entry.outfits.forEach((n, j) => {
      if (i !== j) remove.push(imageKey(entry.batch, n));
    });
    if (i !== -1) {
      for (const name of ['outfits', 'labels', 'hashes'])
        if (entry[name]) entry[name] = [entry[name][i]];
      keep.push(entry);
    }
  }
  if (!remove.length) return;
  state.value = keep;
  await saveState(bucket, archiveKey, state);
  for (let i = 0; i < remove.length; i += 1000)
    await bucket.delete(remove.slice(i, i + 1000));
  if (chosen.some((x) => x.date < oldest))
    await updateList(bucket, 'selections.json', (rows) =>
      rows.filter((x) => x.date >= oldest),
    );
}

export { expireLooks };
