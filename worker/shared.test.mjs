import assert from 'node:assert/strict';
import test from 'node:test';
import { jpeg } from './src/services/jpeg.js';
import { updateLedger } from './src/repositories/state.js';
import { claimUpload } from './src/bot/state.js';
import { wardrobe, photo, user } from './src/services/vision.js';
import { media } from './src/config/media.js';
import { responseText } from './src/services/model-output.js';

test('JPEG work is shared for the identical file, never for a different file with the same name', async () => {
  let reads = 0;
  class CountedFile extends File {
    arrayBuffer() {
      reads++;
      return super.arrayBuffer();
    }
  }
  const file = n => new CountedFile(
    [Uint8Array.of(255, 216, 255, n, 0, 0, 0, 0, 0, 0, 255, 217)],
    'item.jpg', { type: 'image/jpeg' },
  );
  const first = file(1);
  const [a,b] = await Promise.all([jpeg(first), jpeg(first)]);
  assert.equal(a.hash, b.hash);
  assert.equal((await jpeg(first)).hash, a.hash);
  assert.equal(reads, 1);
  assert.notEqual((await jpeg(file(2))).hash, a.hash);
  assert.equal(reads, 2);
});

test('a conflict replays a transition against fresh state, then acknowledges once', async () => {
  const events = [];
  let attempt = 0;
  const bucket = {
    async get() {
      const revision = ++attempt;
      return { etag: String(revision), json: async () => ({ upload: { revision } }) };
    },
    async put(key, bytes, { onlyIf }) {
      assert.equal(onlyIf.etagMatches, String(attempt));
      const { upload } = JSON.parse(bytes);
      events.push('write ' + upload.revision);
      return attempt === 2;
    },
  };
  const result = await claimUpload(bucket, 'upload', () => events.push('ack'), row => row.revision);
  assert.equal(result, 2);
  assert.deepEqual(events, ['write 1', 'write 2', 'ack']);
});

test('read-only ledger decisions never commit and storage errors never replay', async () => {
  let writes = 0;
  const bucket = {
    get: async () => null,
    put: async () => { writes++; throw Error('storage unavailable'); },
  };
  assert.equal(await updateLedger(bucket, 'key', () => ({ result: 'duplicate' })), 'duplicate');
  assert.equal(writes, 0);
  await assert.rejects(updateLedger(bucket, 'key', () => ({ value: {} })), /storage unavailable/);
  assert.equal(writes, 1);
});

test('wardrobe pairs preserve order, metadata, detail and purchase-only role', () => {
  const items = ['a','b'].map(id => ({ id, image: id + '.jpg', category: 'pants', shorts: false }));
  const input = user([photo('product'), ...wardrobe(items, 'wardrobe')]);
  assert.equal(input.content[0].detail, 'high');
  for (const [i, item] of items.entries()) {
    const { image, ...metadata } = item;
    assert.deepEqual(JSON.parse(input.content[1 + i * 2].text), { role: 'wardrobe', ...metadata });
    assert.deepEqual(input.content[2 + i * 2], {
      type: 'input_image', detail: 'low', image_url: media + image,
    });
    assert.deepEqual(JSON.parse(wardrobe(items)[i * 2].text), metadata);
  }
});

test('a later refusal still overrides an earlier answer in style and critique', () => {
  const message = type => ({ type: 'message', content: [{ type, text: '{}' }] });
  const result = { output: [message('output_text'), message('refusal')] };
  for (const arraysOnly of [true, false])
    assert.throws(() => responseText(result, 'refused', arraysOnly), { code: 'refusal' });
});
