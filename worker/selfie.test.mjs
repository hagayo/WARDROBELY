// Offline end-to-end tests of the bundled Telegram handler. No real tokens,
// selfies, wardrobe, Telegram or model servers are used.
import { test, beforeEach, after } from 'node:test';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import { Miniflare, Response } from 'miniflare';

const bridge = randomUUID(),
  owner = '93456',
  bot = '81000';
const catalog = 'wardrobe/catalog.json',
  usage = 'internal/telegram-paid.json',
  uploads = 'internal/telegram-uploads.json';
const photos = await Promise.all(
  Array.from({ length: 8 }, (_, i) =>
    sharp({
      create: {
        width: 90,
        height: 120,
        channels: 3,
        background: { r: i * 30, g: 120, b: 70 },
      },
    })
      .jpeg()
      .toBuffer(),
  ),
);
const known = {
  id: 'shirt-001',
  category: 'shirts',
  image: 'wardrobe/shirts/shirt-001.jpg',
  description: 'חולצה לבנה',
  available: false,
};
const piece = (
  description,
  category = 'shirts',
  status = 'new',
  match = '',
) => ({ description, category, status, match });
const top = piece('סוודר חום', 'sweaters'),
  pants = piece('מכנסיים כחולים', 'pants');
const plans = [],
  edits = [],
  sent = [],
  docs = new Map();
let answer,
  serial = 50,
  failImage,
  failDownload,
  echo;
const worker = new Miniflare({
  modules: true,
  scriptPath: fileURLToPath(new URL('./dist/worker.js', import.meta.url)),
  compatibilityDate: '2026-06-01',
  r2Buckets: ['WARDROBE_BUCKET'],
  bindings: {
    TELEGRAM_BOT_TOKEN: bot + ':' + randomUUID(),
    TELEGRAM_CHAT_ID: owner,
    TELEGRAM_MAKE_TOKEN: bridge,
    OPENAI_API_KEY: randomUUID(),
  },
  outboundService: async (req) => {
    const { hostname, pathname } = new URL(req.url);
    if (hostname === 'api.openai.com') {
      const body = await req.json();
      if (pathname === '/v1/responses') {
        plans.push(body);
        return Response.json({
          output: [
            {
              type: 'message',
              content: [
                {
                  type: 'output_text',
                  text: JSON.stringify({ items: answer }),
                },
              ],
            },
          ],
        });
      }
      if (pathname === '/v1/images/edits') {
        edits.push(body);
        if (failImage && body.prompt.includes(failImage))
          return new Response(null, { status: 503 });
        return Response.json({
          data: [
            { b64_json: photos[echo ? 0 : edits.length].toString('base64') },
          ],
        });
      }
    }
    if (hostname !== 'api.telegram.org')
      throw Error('Unexpected external destination');
    if (pathname.startsWith('/file/')) {
      const id = pathname.split('/').at(-1);
      if (id === failDownload) return new Response(null, { status: 503 });
      return new Response(docs.get(id) ?? photos[0]);
    }
    const method = pathname.split('/').at(-1);
    let result = true;
    if (method === 'getFile') {
      const { file_id } = await req.json();
      result = { file_path: 'photos/' + file_id };
    } else if (method === 'sendDocument') {
      const data = await req.formData();
      const file_id = 'private_preview_' + docs.size;
      docs.set(file_id, Buffer.from(await data.get('document').arrayBuffer()));
      result = { document: { file_id } };
    } else if (method !== 'answerCallbackQuery') sent.push(await req.json());
    return Response.json({ ok: true, result });
  },
});
const bucket = await worker.getR2Bucket('WARDROBE_BUCKET'),
  base = await worker.ready;
const read = async (key) => (await bucket.get(key))?.json();
const put = (key, x) => bucket.put(key, JSON.stringify(x));
const send = async (fields = {}) => {
  const response = await fetch(new URL('/api/telegram', base), {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + bridge },
    body: new URLSearchParams({
      update: String(++serial),
      type: 'private',
      user: owner,
      chat: owner,
      ...fields,
    }),
  });
  if (response.status !== 200) assert.fail(await response.text());
  return response.json();
};
const click = (data, overrides = {}) =>
  send({
    callback: String(serial),
    kind: 'private',
    actor: owner,
    destination: owner,
    bot,
    messageId: '81',
    data,
    ...overrides,
  });
const buttons = () => sent.at(-1).reply_markup.inline_keyboard.flat();
const action = (op) => {
  const b = buttons().find((b) => b.callback_data?.endsWith(':' + op));
  assert.ok(b, op + ' missing from ' + JSON.stringify(sent.at(-1)));
  assert.ok(Buffer.byteLength(b.callback_data) <= 64);
  return b.callback_data;
};
const start = async () => {
  await send({ text: '👕 הארון שלי' });
  await click(action('selfie'));
  await send({ photoId: 'private_source', sourceMessage: String(serial) });
  return action('scan');
};
const scan = async () => click(await start());
beforeEach(async () => {
  plans.length = edits.length = sent.length = 0;
  docs.clear();
  const files = (await bucket.list({ prefix: 'wardrobe/' })).objects;
  if (files.length) await bucket.delete(files.map((x) => x.key));
  answer = [top, pants];
  failImage = failDownload = echo = undefined;
  await put(catalog, { items: [known] });
  await put(usage, {});
  await put(uploads, {});
});
after(() => worker.dispose());

test('private consent, compare unavailable items, opt in to uncertain matches and publish only reviewed documents once', async () => {
  answer = [
    top,
    pants,
    top,
    piece('כובע מוסתר', 'accessories', 'unclear'),
    piece('חולצה', 'shirts', 'possible', known.id),
  ];
  const key = await start();
  assert.equal(plans.length, 0);
  assert.match(sent.at(-1).text, /בינה/);
  assert.deepEqual(await click(key, { actor: 'other' }), { ignored: true });
  await click(key.replace(':scan', ':render'));
  await click('add:' + key.split(':')[1] + ':shirts');
  assert.equal(plans.length, 0);
  assert.equal((await read(catalog)).items.length, 1);
  await Promise.all([click(key), click(key)]);
  assert.equal(plans.length, 1);
  const plan = plans[0],
    content = plan.input[0].content;
  assert.equal(plan.store, false);
  assert.equal(plan.text.format.strict, true);
  assert.equal(content.length, 3);
  assert.ok(content[0].image_url.startsWith('data:image/jpeg;base64,'));
  assert.ok(content[2].image_url.endsWith(known.image));
  assert.equal(edits.length, 0);
  assert.match(sent.at(-1).text, /לא ברור/);
  assert.ok(
    buttons().some((b) => b.text.includes('דומה') && b.text.includes('▫️')),
  );
  const stale = action('render');
  assert.ok(buttons().some((b) => b.url?.endsWith(known.image)));
  await click(action('t3'));
  await click(stale);
  assert.equal(edits.length, 0);
  await click(action('t1'));
  const render = action('render');
  await Promise.all([click(render), click(render)]);
  assert.equal(edits.length, 2);
  assert.equal(docs.size, 2);
  for (const edit of edits) {
    assert.equal(edit.images.length, 1);
    assert.equal(edit.images[0].image_url, content[0].image_url);
    assert.equal(edit.output_format, 'jpeg');
    assert.equal(edit.store, false);
    assert.ok(!edit.prompt.includes(pants.description));
  }
  assert.equal(Object.keys(await read(usage)).length, 3);
  assert.equal((await read(catalog)).items.length, 1);
  assert.equal((await fetch(new URL(uploads, base))).status, 404);
  const save = action('save');
  await Promise.all([click(save), click(save)]);
  const entries = (await read(catalog)).items;
  assert.equal(entries.length, 3);
  assert.deepEqual(entries[0], known);
  assert.deepEqual(
    entries.slice(1).map((x) => x.id),
    ['sweater-001', 'shirt-002'],
  );
  assert.ok(!JSON.stringify(entries).includes('private_'));
  for (const item of entries.slice(1)) {
    const data = Buffer.from(
      await (await bucket.get(item.image)).arrayBuffer(),
    );
    assert.ok([...docs.values()].some((doc) => data.equals(doc)));
    assert.ok(!data.equals(photos[0]));
  }
  assert.ok(!JSON.stringify(await read(uploads)).includes('private_'));
  assert.ok(buttons()[0].url.endsWith('?view=items'));
});
test('cancel, wrong mode, timeout and replay do not charge', async () => {
  const first = await start();
  await click(action('cancel'));
  await click(first);
  const second = await start();
  const ledger = await read(uploads);
  ledger[second.split(':')[1]].expires = 1;
  await put(uploads, ledger);
  await click(second);
  await click('closet:add');
  await send({ photoId: 'single', sourceMessage: String(serial) });
  await click('sf:' + action('shirts').split(':')[1] + ':0:scan');
  assert.equal(plans.length, 0);
  assert.deepEqual(await read(usage), {});
});
test('known and hidden garments have no render button, unknown ID and invalid model data fail closed', async () => {
  for (const items of [
    [piece('חולצה', 'shirts', 'existing', known.id)],
    [],
    [piece('חולצה', 'shirts', 'existing', 'invented')],
    [piece('מעיל', 'other')],
    [piece('שם\nכפתור')],
    Array(13).fill(top),
  ]) {
    answer = items;
    await scan();
    assert.ok(!buttons().some((b) => b.callback_data));
  }
  assert.equal(edits.length, 0);
  assert.equal((await read(catalog)).items.length, 1);
});
test('new catalog entry blocks a stale comparison before spending or publishing', async () => {
  await scan();
  await put(catalog, { items: [known, { ...known, id: 'shirt-002' }] });
  await click(action('render'));
  assert.equal(edits.length, 0);
  assert.match(sent.at(-1).text, /השתנה/);
  await scan();
  await click(action('render'));
  await put(catalog, { items: [known] });
  await click(action('save'));
  assert.equal((await read(catalog)).items.length, 1);
  assert.match(sent.at(-1).text, /השתנה/);
});
test('batch quota reservation is atomic, smaller selection can still fit', async () => {
  const month = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Jerusalem' })
    .format(new Date())
    .slice(0, 7);
  await put(
    usage,
    Object.fromEntries(
      Array.from({ length: 98 }, (_, i) => [String(i), month]),
    ),
  );
  await scan();
  await click(action('render'));
  assert.match(sent.at(-1).text, /מכסה/);
  assert.equal(edits.length, 0);
  assert.equal(Object.keys(await read(usage)).length, 99);
  await click(action('t1'));
  await click(action('render'));
  assert.equal(edits.length, 1);
  assert.equal(Object.keys(await read(usage)).length, 100);
  await scan();
  assert.equal(plans.length, 1);
});
test('reject original echo, tolerate a failed generation, no automatic paid retry', async () => {
  echo = true;
  await scan();
  await click(action('render'));
  assert.equal(docs.size, 0);
  echo = false;
  failImage = pants.description;
  await scan();
  await click(action('render'));
  assert.equal(docs.size, 1);
  await click(action('save'));
  assert.equal((await read(catalog)).items.length, 2);
  assert.equal(edits.length, 4);
});
test('partial publication retries only unsaved documents without another charge', async () => {
  await scan();
  await click(action('render'));
  failDownload = 'private_preview_0';
  await click(action('save'));
  assert.equal((await read(catalog)).items.length, 2);
  assert.match(sent.at(-1).text, /ללא חיוב/);
  failDownload = undefined;
  await click(action('save'));
  assert.equal((await read(catalog)).items.length, 3);
  assert.equal(edits.length, 2);
});
test('owner can deselect a preview and approve a second batch separately', async () => {
  answer = [
    top,
    pants,
    piece('מגפיים', 'shoes'),
    piece('כובע', 'accessories'),
    piece('חגורה', 'accessories'),
  ];
  await scan();
  await click(action('render'));
  assert.equal(edits.length, 4);
  const stale = action('save');
  await click(action('t0'));
  await click(stale);
  assert.equal((await read(catalog)).items.length, 1);
  await click(action('render'));
  assert.equal(edits.length, 5);
  await click(action('save'));
  const entries = (await read(catalog)).items;
  assert.equal(entries.length, 5);
  assert.ok(!entries.some((item) => item.description === top.description));
});

test('the JPEG published must match the private preview exactly', async () => {
  answer = [top];
  await scan();
  await click(action('render'));
  const original = docs.get('private_preview_0');
  docs.set('private_preview_0', photos[6]);
  await click(action('save'));
  assert.equal((await read(catalog)).items.length, 1);
  docs.set('private_preview_0', original);
  await click(action('save'));
  assert.equal((await read(catalog)).items.length, 2);
  assert.equal(edits.length, 1);
});
test('two different pending selfies cannot commit against the same stale closet', async () => {
  answer = [top];
  await scan();
  await click(action('render'));
  const first = action('save');
  await scan();
  await click(action('render'));
  const second = action('save');
  await Promise.all([click(first), click(second)]);
  assert.equal((await read(catalog)).items.length, 2);
  assert.equal(
    (await bucket.list({ prefix: 'wardrobe/sweaters/' })).objects.length,
    1,
  );
});
