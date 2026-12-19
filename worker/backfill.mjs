import sharp from 'sharp';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
const source = 'https://raw.githubusercontent.com/hagayo/WARDROBELY/main/';
const target = 'https://wardrobely-worker.hagayo.workers.dev/';
const write = process.argv.includes('--apply');
const sha = (data) => createHash('sha256').update(data).digest('hex');
async function read(url, opts = {}) {
  const r = await fetch(url, { ...opts, redirect: 'error', cache: 'no-store' });
  if (!r.ok) throw Error(url + ' HTTP ' + r.status);
  return r;
}
const index = async (base) => (await read(base + 'archive/index.json')).json();
const [github, archive] = await Promise.all([index(source), index(target)]);
assert(Array.isArray(github) && Array.isArray(archive));
const missing = github.filter(
  (row) => !archive.some((saved) => saved.batch === row.batch),
);
console.log(
  'Missing batches',
  missing.map((x) => x.batch),
);
if (write && missing.length)
  assert(
    process.env.WARDROBE_ADMIN_TOKEN?.length >= 32,
    'Missing admin secret',
  );
for (const { batch, labels, outfits, format } of missing) {
  assert(
    /^\d{4}-\d{2}-\d{2}-\d{2}$/.test(batch) &&
      ['png', 'jpg', 'webp'].includes(format),
  );
  assert(
    Array.isArray(labels) &&
      labels.length === outfits.length &&
      labels.length >= 1 &&
      labels.length <= 3,
  );
  const body = new FormData(),
    hashes = [];
  body.set('batch', batch);
  for (const [i, n] of outfits.entries()) {
    assert(n === i + 1 && typeof labels[i] === 'string' && labels[i].trim());
    const path = 'archive/' + batch + '/outfit-' + n + '.' + format;
    const bytes = Buffer.from(await (await read(source + path)).arrayBuffer());
    const image =
      format === 'jpg'
        ? bytes
        : await sharp(bytes)
            .jpeg({ quality: 90, chromaSubsampling: '4:4:4' })
            .toBuffer();
    const meta = await sharp(image).metadata();
    assert(meta.format === 'jpeg');
    console.log(batch, n, meta.width, meta.height, image.length);
    hashes.push(sha(image));
    body.append('label', labels[i]);
    body.append('image', new Blob([image], { type: 'image/jpeg' }), n + '.jpg');
  }
  if (!write) continue;
  await read(target + 'api/looks', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + process.env.WARDROBE_ADMIN_TOKEN },
    body,
  });
  const saved = (await index(target)).find((row) => row.batch === batch);
  assert.deepEqual(saved.labels, labels);
  assert.deepEqual(saved.hashes, hashes);
  for (const n of outfits) {
    const r = await read(target + 'archive/' + batch + '/outfit-' + n + '.jpg');
    assert.equal(sha(Buffer.from(await r.arrayBuffer())), hashes[n - 1]);
  }
  console.log('Verified', batch);
}
