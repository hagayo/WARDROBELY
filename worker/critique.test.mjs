// Exercise the built Worker via the private Make bridge with local services.
// The Images emulator doesn't draw overlays, so composite its calls in Sharp.
import { test, beforeEach, after } from 'node:test';
import { randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import { Miniflare, Response } from 'miniflare';
import { imageTestModules } from './test-images.mjs';

const owner = '54321',
  bot = '99876',
  bridge = randomUUID();
const ledger = 'internal/telegram-uploads.json',
  usage = 'internal/telegram-paid.json',
  catalog = 'wardrobe/catalog.json',
  style = 'internal/personal-style.json';
const shirt = {
  id: 'shirt-1',
  description: 'חולצה ירוקה',
  category: 'shirts',
  available: true,
  image: 'wardrobe/shirts/shirt-1.jpg',
};
const items = [
  shirt,
  {
    ...shirt,
    id: 'shirt-2',
    available: false,
    image: 'wardrobe/shirts/shirt-2.jpg',
  },
  { ...shirt, id: 'bad', image: 'internal/hidden.jpg' },
];
const hints = {
  summary: 'סיכום חסוי',
  colors: [{ name: 'כחול', hex: '#263D64', reason: 'לא להעביר' }],
  styles: [{ name: 'ספורטיבי', reason: 'לא להעביר' }],
};
const verdict = {
  usable: true,
  score: 8,
  strengths: 'הנעליים מאזנות את המכנסיים.',
  colors: 'החולצה הכחולה משתלבת עם הג׳ינס.',
  fit: 'האורך נראה מתאים.',
  occasion: 'הגזרה נינוחה לארוחת ערב.',
  improvement: 'אפשר להוסיף ניגודיות.',
};
const choice = {
  id: shirt.id,
  current: 'חולצה כחולה',
  replacement: 'חולצה ירוקה',
  reason: 'הירוק מדגיש את הניגוד לג׳ינס.',
};
const jpeg = (width, height, background) =>
  sharp({ create: { width, height, channels: 3, background } });
const original = await jpeg(720, 1280, '#1234bb')
  .withExifMerge({ IFD0: { ImageDescription: 'private-camera' } })
  .jpeg()
  .toBuffer();
const edited = await jpeg(1024, 1536, '#128812').jpeg().toBuffer();
let review,
  swap,
  generated,
  drop,
  failDraw,
  serial = 10;
const sent = [],
  calls = [],
  photos = [],
  downloads = [],
  ack = [];

async function draw(request) {
  if (failDraw) return new Response('failed', { status: 500 });
  const form = await request.formData();
  const bytes = async (name) => Buffer.from(await form.get(name).arrayBuffer());
  const { transforms, options } = JSON.parse(form.get('params'));
  const [{ width, height, fit }] = transforms;
  assert.equal(options.format, 'image/jpeg');
  const layers = [];
  for (let i = 0; i < 2; i++) {
    const { position, transforms } = JSON.parse(form.get('layer' + i));
    let input = await bytes('image' + i);
    assert.ok(input.equals(i ? downloads.at(-1) : edited));
    for (const t of transforms) {
      input = await sharp(input)
        .resize(t.width, t.height, {
          fit: t.fit === 'pad' ? 'contain' : 'inside',
          background: t.background,
        })
        .png()
        .toBuffer();
    }
    layers.push({ input, ...position });
  }
  const buffer = await sharp(await bytes('canvas'))
    .resize(width, height, { fit })
    .composite(layers)
    .jpeg({ quality: options.quality })
    .toBuffer();
  return new Response(buffer, { headers: { 'Content-Type': 'image/jpeg' } });
}
const worker = new Miniflare({
  modules: imageTestModules,
  compatibilityDate: '2026-06-01',
  r2Buckets: ['WARDROBE_BUCKET'],
  bindings: {
    TELEGRAM_BOT_TOKEN: bot + ':' + randomUUID(),
    TELEGRAM_CHAT_ID: owner,
    TELEGRAM_MAKE_TOKEN: bridge,
    OPENAI_API_KEY: randomUUID(),
  },
  outboundService: async (request) => {
    const { hostname, pathname } = new URL(request.url);
    if (hostname === 'cutout.test' && pathname === '/compare')
      return draw(request);
    if (hostname === 'api.telegram.org') {
      const method = pathname.split('/').at(-1);
      if (method === 'getFile') {
        const { file_id } = await request.json();
        return Response.json({
          ok: true,
          result: { file_path: 'photos/' + file_id + '.jpg' },
        });
      }
      if (pathname.startsWith('/file/')) {
        downloads.push(null);
        return new Response(
          pathname.endsWith('/bad.jpg') ? 'bad jpeg' : original,
        );
      }
      if (method === 'sendPhoto') {
        const form = await request.formData();
        photos.push({
          bytes: Buffer.from(await form.get('photo').arrayBuffer()),
          caption: form.get('caption'),
          owner: form.get('chat_id'),
        });
      } else {
        const body = await request.json();
        if (method === 'answerCallbackQuery') ack.push(body);
        else sent.push({ method, ...body });
      }
      return Response.json({ ok: true, result: { message_id: serial } });
    }
    if (hostname === 'api.openai.com') {
      const data = await request.json();
      calls.push(data);
      if (pathname === '/v1/responses') {
        const isReview = data.text.format.name === 'outfit_critique';
        const input = data.input[0].content;
        downloads[downloads.length - 1] = Buffer.from(
          input[1].image_url.split(',')[1],
          'base64',
        );
        if (!isReview && drop === 'swap') await put(catalog, { items: [] });
        const payload = isReview ? review : swap;
        if (!payload)
          return Response.json(
            { error: { message: 'private-provider' } },
            { status: 503 },
          );
        return Response.json({
          output: [
            {
              type: 'message',
              content: [{ type: 'output_text', text: JSON.stringify(payload) }],
            },
          ],
        });
      }
      if (pathname === '/v1/images/edits') {
        if (drop === 'image') await put(catalog, { items: [] });
        return Response.json({
          data: [{ b64_json: generated.toString('base64') }],
        });
      }
    }
    throw Error('Unexpected network call');
  },
});
const bucket = await worker.getR2Bucket('WARDROBE_BUCKET');
const put = (key, data) => bucket.put(key, JSON.stringify(data));
const read = async (key) => (await bucket.get(key)).json();
const base = await worker.ready;
const send = async (text, fields = {}) => {
  const body = new URLSearchParams({
    text,
    update: String(++serial),
    user: owner,
    chat: owner,
    type: 'private',
    ...fields,
  });
  const r = await fetch(new URL('api/telegram', base), {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + bridge },
    body,
  });
  assert.equal(r.status, 200);
  return r.json();
};
const cb = (data, fields = {}) =>
  send('', {
    data,
    callback: String(serial),
    messageId: '81',
    kind: 'private',
    actor: owner,
    destination: owner,
    bot,
    ...fields,
  });
const last = () => sent.at(-1);
const buttons = () => last().reply_markup.inline_keyboard.flat();
const click = (label) => buttons().find((b) => b.text === label).callback_data;
const photo = (photoId = 'selfie') =>
  send('', { photoId, sourceMessage: String(serial) });
async function start(file) {
  await send('👕 הארון שלי');
  await cb(click('איך אני נראה?'));
  assert.match(last().text, /סלפי/);
  await photo(file);
  return click('דלג על האירוע');
}
async function ready() {
  await cb(await start());
  return click('ביקורת בתשלום');
}
async function upgrade() {
  await cb(await ready());
  return click('✨ המלצה לשדרוג הלוק');
}
const count = async () => Object.keys(await read(usage)).length;
beforeEach(async () => {
  for (const a of [calls, photos, sent, downloads, ack]) a.length = 0;
  drop = null;
  failDraw = false;
  review = verdict;
  swap = choice;
  generated = edited;
  await Promise.all([
    put(catalog, { items }),
    put(style, hints),
    put(ledger, {}),
    put(usage, {}),
    bucket.put(shirt.image, edited),
  ]);
});
after(() => worker.dispose());

test('event, review, one available replacement, original right and edit left in one JPEG', async () => {
  const skip = await start();
  await send('ארוחת ערב');
  assert.match(last().text, /ארוחת ערב/);
  assert.equal(downloads.length, 0);
  assert.equal(calls.length, 0);
  const yes = click('ביקורת בתשלום');
  await cb(skip);
  await Promise.all([cb(yes), cb(yes)]);
  assert.match(last().text, /8\/10/);
  for (const key of ['strengths', 'colors', 'fit', 'occasion', 'improvement'])
    assert.ok(last().text.includes(verdict[key]));
  assert.equal(buttons().length, 1);
  assert.match(last().text, /שתי בקשות בתשלום/);
  assert.equal(calls.length, 1);
  assert.equal(await count(), 1);
  const input = calls[0].input[0].content;
  assert.equal(input.length, 2);
  assert.equal(JSON.parse(input[0].text).occasion, 'ארוחת ערב');
  assert.match(input[0].text, /ספורטיבי/);
  assert.doesNotMatch(
    JSON.stringify(calls),
    /סיכום חסוי|לא להעביר|full-body|wardrobe\//,
  );
  assert.equal((await sharp(downloads[0]).metadata()).exif, undefined);
  const button = click('✨ המלצה לשדרוג הלוק');
  await Promise.all([cb(button), cb(button)]);
  await cb(yes);
  await cb(button);
  assert.equal(calls.length, 3);
  assert.equal(await count(), 3);
  assert.equal(downloads.length, 2);
  assert.ok(calls.every((x) => x.store === false));
  const selection = calls[1].input[0].content;
  assert.equal(selection.length, 4);
  assert.equal(JSON.parse(selection[0].text).review.score, 8);
  assert.equal(selection[1].image_url, input[1].image_url);
  assert.deepEqual(calls[1].text.format.schema.properties.id.enum, [
    '',
    shirt.id,
  ]);
  assert.ok(selection[3].image_url.endsWith(shirt.image));
  assert.deepEqual(calls[2].images, [
    { image_url: input[1].image_url },
    { image_url: selection[3].image_url },
  ]);
  assert.match(calls[2].prompt, /חולצה כחולה/);
  assert.match(last().text, /חולצה ירוקה/);
  assert.equal(photos.length, 1, last().text);
  assert.equal(photos[0].owner, owner);
  const { data, info } = await sharp(photos[0].bytes)
    .raw()
    .toBuffer({ resolveWithObject: true });
  assert.deepEqual([info.width, info.height], [2048, 1536]);
  const pixel = (x) =>
    Array.from(
      data.subarray((info.width * 768 + x) * 3, (info.width * 768 + x) * 3 + 3),
    );
  assert.ok(pixel(512)[1] > 120 && pixel(512)[2] < 40);
  assert.ok(pixel(1536)[2] > 160 && pixel(1536)[1] < 75);
  assert.deepEqual(await read(catalog), { items });
  assert.deepEqual(await read(style), hints);
  assert.doesNotMatch(
    JSON.stringify(await read(ledger)),
    /ארוחת ערב|selfie|נעליים/,
  );
  assert.equal(await bucket.head('archive/index.json'), null);
});

test('owner, private chat, cancellation and cross-flow isolation before any cost', async () => {
  assert.equal((await cb('closet:critique', { actor: '10' })).ignored, true);
  assert.equal((await cb('closet:critique', { kind: 'group' })).ignored, true);
  assert.equal(sent.length, 0);
  await cb('closet:critique');
  await cb(click('ביטול'));
  await photo();
  assert.match(last().text, /מה תרצה/);
  const skip = await start(),
    id = skip.split(':')[1],
    cancel = click('ביטול');
  for (const wrong of [
    'fit:' + id + ':upgrade',
    'fit:' + id + ':review',
    'style:' + id + ':run',
    'add:' + id + ':look',
    'add:' + id + ':back',
    'sf:' + id + ':0:scan',
  ])
    await cb(wrong);
  assert.equal((await read(ledger))[id].step, 'occasion');
  await cb(cancel);
  await cb(skip);
  assert.equal((await read(ledger))[id].file, undefined);
  const approval = await ready();
  await cb(click('ביטול'));
  await cb(approval);
  assert.equal(downloads.length, 0);
  assert.equal(await count(), 0);
  assert.equal(calls.length, 0);
});
test('text is optional, overlong input and duplicate delivery cannot attach a second event', async () => {
  const skip = await start();
  await send('א'.repeat(181));
  assert.match(last().text, /180/);
  await cb(skip);
  await bucket.delete(style);
  await cb(click('ביקורת בתשלום'));
  assert.doesNotMatch(last().text, /התאמה לאירוע/);
  assert.deepEqual(JSON.parse(calls[0].input[0].content[0].text), {
    occasion: '',
  });
  await start();
  await send('מסיבת יום הולדת');
  const old = String(serial);
  await start();
  await send('מסיבת יום הולדת', { update: old });
  assert.match(last().text, /לאיזה אירוע/);
  await send('👕 הארון שלי');
  assert.ok(click('איך אני נראה?'));
  assert.equal((await read(ledger)).next, undefined);
});
test('expired consent and expired upgrade never run a paid request', async () => {
  for (const key of [await ready(), await upgrade()]) {
    const rows = await read(ledger);
    rows[key.split(':')[1]].expires = 1;
    await put(ledger, rows);
    await cb(key);
    assert.match(ack.at(-1).text, /פגה/);
  }
  assert.equal(downloads.length, 1);
  assert.equal(await count(), 1);
});
test('unusable selfie, bad score, invalid fields and provider failure never offer an edit', async () => {
  for (const [value, pattern] of [
    [{ usable: false, score: 0, strengths: 'שלח צילום גוף אחד' }, /צילום גוף/],
    [{ ...verdict, score: 11 }, /ציון תקין/],
    [{ ...verdict, fit: 'טקסט https://example.com' }, /קישור/],
    [null, /503/],
  ]) {
    review = value;
    const key = await ready();
    await cb(key);
    assert.match(last().text, pattern);
    assert.doesNotMatch(last().text, /private-provider/);
    assert.equal(buttons().length, 0);
    await cb(key);
  }
  assert.equal(calls.length, 4);
  assert.equal(photos.length, 0);
});
test('malformed JPEG never consumes quota', async () => {
  await cb(await start('bad'));
  await cb(click('ביקורת בתשלום'));
  assert.match(last().text, /לקרוא את הסלפי/);
  assert.equal(await count(), 0);
  assert.equal(calls.length, 0);
});
test('empty wardrobe still gets a critique and no upgrade offer', async () => {
  await put(catalog, { items: [] });
  await cb(await ready());
  assert.match(last().text, /8\/10/);
  assert.equal(buttons().length, 0);
  assert.equal(calls.length, 1);
});
test('no suitable swap or unavailable ID stops before image generation', async () => {
  swap = { id: '', reason: 'הייתי שומרת את הלוק כפי שהוא.' };
  await cb(await upgrade());
  assert.equal(last().text, swap.reason);
  swap = { ...choice, id: 'shirt-2' };
  await cb(await upgrade());
  assert.match(last().text, /אינו זמין/);
  assert.equal(calls.length, 4);
  assert.equal(photos.length, 0);
});
test('check availability at click, before image generation, and before sending the result', async () => {
  const key = await upgrade();
  await put(catalog, { items: [] });
  await cb(key);
  assert.equal(calls.length, 1);
  for (const stage of ['swap', 'image']) {
    drop = stage;
    await put(catalog, { items });
    await cb(await upgrade());
    assert.match(last().text, /לא זמין/);
  }
  assert.equal(calls.length, 6);
  assert.equal(photos.length, 0);
});
test('bad model image or failed composition preserves the recommendation and cannot retry', async () => {
  for (const fail of [false, true]) {
    failDraw = fail;
    generated = fail ? edited : original;
    const key = await upgrade();
    await cb(key);
    assert.match(last().text, fail ? /חיבור הסלפי/ : /אינה תקינה/);
    assert.ok(sent.at(-2).text.includes(choice.reason));
    await cb(key);
  }
  assert.equal(calls.length, 6);
  assert.equal(photos.length, 0);
});
test('the shared monthly limit guards each step including the final image', async () => {
  const month = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Jerusalem' })
    .format(new Date())
    .slice(0, 7);
  for (const left of [2, 1, 0]) {
    const used = Object.fromEntries(
      Array.from({ length: 100 - left }, (_, i) => [i, month]),
    );
    await put(usage, used);
    if (left) await cb(await upgrade());
    else await cb(await ready());
    assert.equal(await count(), 100);
    assert.match(last().text, /מכסה/);
  }
  assert.equal(calls.length, 3);
  assert.equal(photos.length, 0);
});

test('look-like event text cannot launch unrelated paid looks while waiting for an occasion', async () => {
  await start();
  await send('לוק: ערב חג');
  assert.match(last().text, /ערב חג/);
  assert.equal(click('ביקורת בתשלום').endsWith(':review'), true);
  assert.equal(calls.length, 0);
});
test('a catalog outage cannot swallow a completed review', async () => {
  const key = await ready();
  await bucket.delete(catalog);
  await cb(key);
  assert.match(last().text, /8\/10/);
  assert.match(last().text, /אינו זמין כרגע/);
  assert.equal(buttons().length, 0);
});
