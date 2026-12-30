import { itemBytes } from '../config/limits.js';
import { requireValid } from '../shared/http.js';
import { digest } from '../shared/values.js';

async function jpeg(file) {
  requireValid(file instanceof File && file.type === 'image/jpeg', 415);
  requireValid(file.size > 10 && file.size <= itemBytes, 413);
  const data = new Uint8Array(await file.arrayBuffer());
  requireValid(
    data[0] === 255 &&
      data[1] === 216 &&
      data[2] === 255 &&
      data.at(-2) === 255 &&
      data.at(-1) === 217,
    415,
  );
  return { data, hash: await digest(data) };
}

export { jpeg };
