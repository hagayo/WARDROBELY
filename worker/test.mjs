import { Miniflare } from 'miniflare';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
const owner = randomUUID(),
  publisher = randomUUID();
const worker = new Miniflare({
  modules: true,
  scriptPath: fileURLToPath(new URL('./dist/worker.js', import.meta.url)),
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
  assert.equal((await call('health', 200)).version, 'wardrobely-6.6.10');
  for (const kind of ['originals', 'tryons']) {
    const folder = 'inspirations/' + kind + '/';
    const index = folder + 'index.json';
    assert.deepEqual(await call(index, 200), []);
    const rows = Array.from({ length: 31 }, (_, n) => ({
      inspirationId: 'insp_' + n,
      image: folder + n + '.jpg',
    }));
    await bucket.put(index, JSON.stringify(rows));
    await bucket.put(rows[0].image, 'visible');
    await bucket.put(rows[30].image, 'hidden');
    assert.deepEqual(await call(index, 200), rows.slice(0, 30));
    assert.equal(await call(rows[0].image, 200), 'visible');
    await call(rows[30].image, 404);
    await call(folder + 'private.json', 404);
    await bucket.delete(index);
    await call(rows[0].image, 404);
  }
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
  assert.equal((await call('health',200)).backgroundRemovalConfigured,false);
  await call('api/items',503,'POST',owner,form);
  assert.deepEqual((await call('wardrobe/catalog.json',200)).items,[]);
  form.set('background','white');
  const item = await call('api/items', 201, 'POST', owner, form);
  assert.equal(item.id, 'shirt-001');
  assert.equal(item.catalog.items[0].image, 'wardrobe/shirts/shirt-001.jpg');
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
  const upload = (category) => {
    const body = new FormData();
    body.set('category', category);
    body.set('background','white');
    body.set('image', photo(1), 'item.jpg');
    return call('api/items', 201, 'POST', owner, body);
  };
  const parallel = await Promise.all(['shirts', 'shorts', 'shoes'].map(upload));
  assert.deepEqual(
    parallel.map((x) => x.id),
    ['shirt-002', 'pants-001', 'shoes-001'],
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
  assert.equal((await upload('pants')).id, 'pants-002');
  // Mixed legacy formats, a gap, and an existing highest number, out of order.
  const catalog = await call('wardrobe/catalog.json', 200);
  for (const suffix of [
    '004',
    '001',
    randomUUID(),
    '123456789012345678901234',
  ]) {
    const id = 'sweater-' + suffix;
    catalog.items.push({
      id,
      category: 'sweaters',
      image: 'wardrobe/sweaters/' + id + '.jpg',
    });
  }
  await bucket.put('wardrobe/catalog.json', JSON.stringify(catalog));
  const sweaters = await Promise.all(
    Array.from({ length: 4 }, () => upload('sweaters')),
  );
  assert.deepEqual(sweaters.map((x) => x.id).sort(), [
    'sweater-005',
    'sweater-006',
    'sweater-007',
    'sweater-008',
  ]);
  const saved = await call('wardrobe/catalog.json', 200);
  assert.equal(saved.items.length, catalog.items.length + 4);
  assert.deepEqual(saved.items.slice(0, catalog.items.length), catalog.items);
  for (const { id } of sweaters) {
    const key = 'wardrobe/sweaters/' + id + '.jpg';
    assert.equal(saved.items.find((x) => x.id === id).image, key);
    await call(key, 200);
  }
  await call('api/items/sweater-008', 200, 'DELETE', owner);
  assert.equal((await upload('sweaters')).id, 'sweater-009');
  await call('api/items/sweater-008', 404, 'DELETE', owner);
  // Never overwrite an unindexed object, even one with identical content.
  const orphan = 'wardrobe/coats/coat-001.jpg';
  await bucket.put(orphan, 'keep');
  assert.equal((await upload('coats')).id, 'coat-002');
  assert.equal(await (await bucket.get(orphan)).text(), 'keep');
  // Deleting the highest pre-upgrade ID before any upload also preserves it.
  const prior = await call('wardrobe/catalog.json', 200);
  prior.items.push({
    id: 'shoes-999',
    category: 'shoes',
    image: 'wardrobe/shoes/shoes-999.jpg',
  });
  await bucket.put('wardrobe/catalog.json', JSON.stringify(prior));
  await call('api/items/shoes-999', 200, 'DELETE', owner);
  assert.equal((await upload('shoes')).id, 'shoes-1000');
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
  // Existing Make contract, disjoint rights. A grant binds all public fields
  // and the exact JPEG, and does not consume a look sequence number.
  const sha = (data) => createHash('sha256').update(data).digest('hex');
  const sample = Buffer.from([255,216,255,0,0,0,0,0,0,7,255,217]);
  const desc = 'צעיף כחול כהה';
  const scope = 'item-' + sha(['accessories', desc, sha(sample)].join('\n'));
  const itemGrant = await grant(scope);
  assert.equal(itemGrant.batch, scope);
  assert.equal((await call('health', 200)).itemGrants, 'item-v1');
  await call('api/grants', 400, 'POST', publisher, '{"requestId":"item-invalid"}');
  const importForm = (cat = 'accessories', label = desc, bytes = sample) => {
    const f = new FormData();
    f.append('category', cat);
    f.append('description', label);
    f.append('image', new Blob([bytes], { type: 'image/jpeg' }), 'item.jpg');
    return f;
  };
  const key = itemGrant.token;
  await call('api/items', 401, 'POST', token, importForm());
  await call('api/items', 401, 'POST', key + 'x', importForm());
  await call('api/items', 401, 'POST', key.replace(String(itemGrant.expires), '1000000000000'), importForm());
  await call('api/looks', 401, 'POST', key, look);
  await call('api/grants', 401, 'POST', key, JSON.stringify({ requestId: scope }));
  await call('api/items/shoes-1000', 401, 'DELETE', key);
  await call('api/items/shoes-1000', 401, 'PATCH', key, '{"available":false}');
  await call('api/items', 403, 'POST', key, importForm('shirts'));
  await call('api/items', 403, 'POST', key, importForm('accessories', 'other'));
  await call('api/items', 403, 'POST', key, importForm('accessories', desc, Buffer.from(sample).fill(8,9,10)));
  const extra = importForm();
  extra.append('description', 'extra');
  await call('api/items', 400, 'POST', key, extra);
  const sendItem = () => fetch(new URL('api/items', workerURL), {
    method: 'POST', headers: { Authorization: 'Bearer ' + key }, body: importForm(),
  });
  const workerURL = await worker.ready;
  const responses = await Promise.all([sendItem(), sendItem()]);
  assert.deepEqual(responses.map(x => x.status).sort(), [200, 201]);
  for (const r of responses) {
    assert.deepEqual(await r.json(), { id: 'accessory-001', created: r.status === 201 });
  }
  const again = await call('api/items', 200, 'POST', (await grant(scope)).token, importForm());
  assert.equal(again.created, false);
  const accessories = (await call('wardrobe/catalog.json', 200)).items.filter(x => x.category === 'accessories');
  assert.equal(accessories.length, 1);
  assert.equal(accessories[0].description, desc);
  assert.equal((await bucket.list({ prefix: 'wardrobe/accessories/' })).objects.length, 1);
  assert.equal(sha(Buffer.from(await (await bucket.get(accessories[0].image)).arrayBuffer())), sha(sample));
  await call(accessories[0].image, 200);
  await call('api/items/' + again.id, 200, 'DELETE', owner);
  await call('api/items', 409, 'POST', key, importForm());
  assert.deepEqual(await call('archive/index.json', 200), []);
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
