import { Miniflare } from 'miniflare';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
const owner = randomUUID(),
  publisher = randomUUID();
const worker = new Miniflare({
  modules: true,
  scriptPath: fileURLToPath(new URL('./src/index.js', import.meta.url)),
  compatibilityDate: '2026-06-01',
  bindings: { WARDROBE_ADMIN_TOKEN: owner, LOOK_PUBLISH_TOKEN: publisher },
  r2Buckets: ['WARDROBE_BUCKET'],
});
async function call(path, status, method = 'GET', token, body) {
  const headers = token ? { Authorization: 'Bearer ' + token } : {};
  const r = await fetch(new URL(path, await worker.ready), {
    method,
    headers,
    body,
  });
  const result = await r.text();
  assert.equal(
    r.status,
    status,
    path + ' ' + r.status + ' ' + result.slice(0, 90),
  );
  return result.startsWith('{') || result.startsWith('[')
    ? JSON.parse(result)
    : result;
}
try {
  const bucket = await worker.getR2Bucket('WARDROBE_BUCKET');
  await bucket.put('wardrobe/catalog.json', '{"version":1,"items":[]}');
  await bucket.put('archive/index.json', '[]');
  await call('health', 200);
  await call('import/today.json', 401, 'PUT');
  await call('api/items', 401, 'POST', publisher);
  await call('api/items', 401, 'POST', 'bad');
  const photo = (i) =>
    new Blob(
      [
        process.argv[2]
          ? readFileSync(process.argv[2] + '/' + i + '.jpg')
          : Buffer.from('/9j/4AAQSkZJRgABAQAAAQABAAD/2Q==', 'base64'),
      ],
      { type: 'image/jpeg' },
    );
  const form = new FormData();
  form.set('category', 'shirts');
  form.set('image', photo(1), 'test.jpg');
  const item = await call('api/items', 201, 'POST', owner, form);
  const path = 'api/items/' + item.id;
  await call(item.catalog.items[0].image, 200);
  await call(path, 401, 'DELETE', publisher);
  await call(path, 400, 'PATCH', owner, '{"id":"oops"}');
  assert.equal(
    (await call(path, 200, 'PATCH', owner, '{"available":false}')).available,
    false,
  );
  await call(path, 200, 'DELETE', owner);
  await call(item.catalog.items[0].image, 404);
  // All acknowledged uploads must survive other simultaneous catalog writes.
  const parallel = await Promise.all(
    ['shirts', 'shorts', 'shoes'].map((category) => {
      const body = new FormData();
      body.set('category', category);
      body.set('image', photo(1), 'item.jpg');
      return call('api/items', 201, 'POST', owner, body);
    }),
  );
  const stored = (await call('wardrobe/catalog.json', 200)).items;
  assert.equal(stored.length, 3);
  assert.equal(new Set(stored.map((row) => row.id)).size, 3);
  for (const res of parallel) {
    const row = stored.find((x) => x.id === res.id);
    assert.ok(row);
    await call(row.image, 200);
  }
  assert.ok(stored.some((row) => row.category === 'pants' && row.shorts));
  const date = new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'Asia/Jerusalem',
  }).format(new Date());
  const batch = date + '-01',
    look = new FormData();
  look.set('batch', batch);
  for (let i = 1; i <= (process.argv[2] ? 3 : 1); i++) {
    look.append('label', 'מכנסיים ' + i);
    look.append('image', photo(i), i + '.jpg');
  }
  await call('api/looks', 401, 'POST', null);
  await call('api/looks', 401, 'POST', publisher);
  await call('api/initialize', 401, 'POST', publisher);
  await call('api/initialize', 200, 'POST', owner);
  for (const name of ['selections', 'ratings', 'preferences']) {
    assert.deepEqual(
      await call(name + '.json', 200),
      JSON.parse(
        readFileSync(new URL('./defaults/' + name + '.json', import.meta.url)),
      ),
    );
  }
  await bucket.put('ratings.json', '[5]');
  await call('api/initialize', 200, 'POST', owner);
  assert.deepEqual(await call('ratings.json', 200), [5]);
  const { token, batch: assigned } = await call(
    'api/grants',
    201,
    'POST',
    publisher,
    JSON.stringify({ requestId: 'daily-job-1' }),
  );
  await call(
    'api/grants',
    400,
    'POST',
    publisher,
    JSON.stringify({ batch: '2000-01-01-01' }),
  );
  assert.equal(assigned, batch);
  const grant = (requestId) =>
    call('api/grants', 201, 'POST', publisher, JSON.stringify({ requestId }));
  const concurrent = await Promise.all(
    ['telegram-123', 'telegram-124', 'telegram-123', 'daily-job-1'].map(grant),
  );
  assert.equal(concurrent[0].batch, concurrent[2].batch);
  assert.equal(concurrent[3].batch, batch);
  assert.deepEqual(
    concurrent
      .slice(0, 2)
      .map((x) => x.batch)
      .sort(),
    [date + '-02', date + '-03'],
  );
  await call('api/looks', 403, 'POST', owner, look);
  await call('api/looks', 401, 'POST', token + 'x');
  look.set('batch', date + '-02');
  await call('api/looks', 403, 'POST', token, look);
  look.set('batch', batch);
  await call('api/looks', 201, 'POST', token, look);
  await call('api/looks', 200, 'POST', token, look);
  assert.equal((await call('today.json', 200)).batch, batch);
  await call('archive/' + batch + '/outfit-1.jpg', 200);
  await call('internal/' + batch + '.json', 404);
  await call('api/looks/' + batch, 401, 'DELETE', publisher);
  await call('api/looks/' + batch, 200, 'DELETE', owner);
  await call('api/looks', 409, 'POST', token, look);
  assert.deepEqual(await call('archive/index.json', 200), []);
  console.log('Passed');
} finally {
  await worker.dispose();
}
