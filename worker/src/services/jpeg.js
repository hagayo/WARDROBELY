import { itemBytes } from '../config/limits.js';
import { requireValid } from '../shared/http.js';
import { digest } from '../shared/values.js';

// File bytes are immutable. Keep the checked bytes only for the lifetime of
// this File, so importing the same object never rereads or rehashes it.
const verified = new WeakMap();

export function checkJpegFile(file) {
  requireValid(file instanceof File && file.type === 'image/jpeg', 415);
  requireValid(file.size > 10 && file.size <= itemBytes, 413);
}

export function hasJpegMarkers(start, end = start) {
  return start[0] === 255 && start[1] === 216 && start[2] === 255 &&
    end.at(-2) === 255 && end.at(-1) === 217;
}

async function jpeg(file) {
  checkJpegFile(file);
  if (!verified.has(file)) verified.set(file, readImage(file));
  return verified.get(file);
}

async function readImage(file) {
  const data = new Uint8Array(await file.arrayBuffer());
  requireValid(hasJpegMarkers(data), 415);
  return { data, hash: await digest(data) };
}

export { jpeg };
