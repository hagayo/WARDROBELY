import { libraryLimit } from '../config/limits.js';
import { createImage } from './state.js';
import { jpeg } from '../services/jpeg.js';
import { requireValid } from '../shared/http.js';

const libraryIndex = (kind) => 'inspirations/' + kind + '/index.json';

async function readLibrary(bucket, kind) {
  const object = await bucket.get(libraryIndex(kind));
  const rows = object ? await object.json() : [];
  requireValid(Array.isArray(rows), 503);
  return { rows, etag: object?.etag };
}

// The two indexes rotate independently. Only remove objects from this library
// after a conditional write has made the new index visible.
async function saveLibraryPhoto(bucket, kind, inspirationId, file) {
  const folder = 'inspirations/' + kind + '/';
  const image = folder + inspirationId + '.jpg';
  const entry = { inspirationId, image, createdAt: new Date().toISOString() };
  if (kind === 'tryons') entry.source = 'inspiration_exact';
  await createImage(bucket, image, await jpeg(file));
  for (let attempt = 0; attempt < 6; attempt++) {
    const { rows, etag } = await readLibrary(bucket, kind);
    if (rows.some((row) => row.image === image)) return image;
    const next = [entry, ...rows];
    const expired = next.splice(libraryLimit);
    const saved = await bucket.put(libraryIndex(kind), JSON.stringify(next), {
      onlyIf: etag ? { etagMatches: etag } : { etagDoesNotMatch: '*' },
      httpMetadata: { contentType: 'application/json' },
    });
    if (!saved) continue;
    const keys = expired
      .map((row) => row.image)
      .filter(
        (key) =>
          typeof key === 'string' &&
          key.startsWith(folder) &&
          /^[a-zA-Z0-9_-]+\.jpg$/.test(key.slice(folder.length)) &&
          !next.some((row) => row.image === key),
      );
    if (keys.length)
      await bucket
        .delete(keys)
        .catch(() => console.warn('Inspiration cleanup incomplete', kind));
    return image;
  }
  throw Error('Library is busy');
}

export { readLibrary, saveLibraryPhoto };
