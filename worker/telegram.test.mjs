import sharp from 'sharp';
const downloads = [];
const garmentBytes = await sharp({
  create: { width: 80, height: 120, channels: 3, background: '#246be1' },
})
  .withMetadata({ orientation: 6 })
  .withExifMerge({ IFD0: { ImageDescription: 'private camera' } })
  .jpeg({ quality: 90 })
  .toBuffer();
import { Miniflare, Response } from 'miniflare';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import {albumMarks} from './src/services/album-marks.js';
import {imageTestModules,simulateAlbum,simulateCutout,cutouts} from './test-images.mjs';
import {signTicket} from './src/services/grants.js';
let failCutout=false,failAlbum=false;
import test from 'node:test';
const admin = randomUUID(),
  publisher = randomUUID(),
  bridge = randomUUID(),
  owner = '54321',
  bot = '99999';
const fixtures=await Promise.all(Array.from({length:8},(_,i)=>sharp({
  create:{width:300,height:450,channels:3,background:{r:240,g:235,b:210+i*5}},
}).jpeg({quality:90}).toBuffer()));
const jpg = (i) => fixtures[i%fixtures.length];
const iso = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Asia/Jerusalem',
}).format(new Date());
const callbacks = [],
  sent = [],
  edits = [],
  plans = [];
const panorama = await sharp({
  create: { width: 2304, height: 768, channels: 3, background: '#fff' },
})
  .jpeg()
  .toBuffer();
const sampleStyle = {
  usable: true,
  summary: 'תיאור פנים פרטי',
  colors: ['#101011', '#121213', '#141415', '#161617', '#1818ff'].map(
    (hex, i) => ({ name: 'צבע דוגמה ' + i, hex, reason: 'נימוק פרטי לגוון' }),
  ),
  styles: [{ name: 'סגנון דוגמה', reason: 'נימוק פרטי לסגנון' }],
};
let styleResponse, analysis = sampleStyle,
  comparison = panorama;
let inspirationMode='plain';
let reviewMode='skip';
const modelRequests=[], sequence=[];
let messageId = 1000,
  broken = false,
  rejectExact = false,
  noMatch = false,
  invalid = false,
  serial = 100;
const worker = new Miniflare({
  modules: imageTestModules,
  compatibilityDate: '2026-06-01',
  bindings: {
    WARDROBE_ADMIN_TOKEN: admin,
    LOOK_PUBLISH_TOKEN: publisher,
    TELEGRAM_BOT_TOKEN: bot + ':' + randomUUID(),
    TELEGRAM_CHAT_ID: owner,
    TELEGRAM_MAKE_TOKEN: bridge,
    OPENAI_API_KEY: randomUUID(),
  },
  r2Buckets: ['WARDROBE_BUCKET'],
  outboundService: async (request) => {
    const { hostname, pathname } = new URL(request.url);
    if (hostname==='cutout.test')return pathname==='/segment'?simulateCutout(request,failCutout):simulateAlbum(request,failAlbum);
    if (hostname === 'api.telegram.org') {
      const method = pathname.split('/').at(-1);
      if (method === 'getFile') {
        const { file_id: id } = await request.json();
        return Response.json({
          ok: true,
          result: {
            file_path:
              id === 'bad'
                ? '../secret'
                : (id === 'document' ? 'documents/' : 'photos/') + id + '.jpg',
            file_size: id === 'big' ? 14000000 : garmentBytes.length,
          },
        });
      }
      if (pathname.startsWith('/file/')) {
        downloads.push(pathname.split('/').slice(-2).join('/'));
        return new Response(
          pathname.endsWith('malformed.jpg') ? Buffer.from([255,216,255,0,0,0,0,0,0,1,255,217]) : garmentBytes,
        );
      }
      if (method === 'sendMediaGroup') {
        if (broken) return Response.json({ ok: false }, { status: 500 });
        const form = await request.formData();
        assert.equal(form.has('reply_markup'), false);
        const media = JSON.parse(form.get('media'));
        const archive = await read('archive/index.json');
        const chat = form.get('chat_id');
        assert.ok(media.length >= 2 && media.length <= 10);
        const photos = await Promise.all(media.map(async (item) => {
          assert.equal(item.type, 'photo');
          const image = form.get(item.media.replace('attach://', ''));
          return {
            message_id: ++messageId,
            caption: item.caption,
            bytes: Buffer.from(await image.arrayBuffer()),
            chat,
            archive,
          };
        }));
        sent.push({ method, photos });
        return Response.json({ ok: true, result: photos.map(({ message_id }) => ({ message_id })) });
      }
      if (method === 'sendPhoto' || method === 'sendDocument') {
        if (broken) return Response.json({ ok: false }, { status: 500 });
        const form = await request.formData();
        const photo = form.get('photo') || form.get('document');
        sequence.push([method,form.get('caption')]);
        if (reviewMode==='noDelivery') return Response.json({ok:false},{status:500});
        sent.push({
          message_id: ++messageId,
          method,
          caption: form.get('caption'),
          markup: JSON.parse(form.get('reply_markup')),
          bytes: Buffer.from(await photo.arrayBuffer()),
          chat: form.get('chat_id'),
          archive: await read('archive/index.json'),
        });
        return Response.json({ ok: true, result: { message_id: messageId } });
      } else {
        const data = await request.json();
        if(method==='editMessageCaption'){
          sequence.push(method);
          if(reviewMode==='captionFail')return Response.json({ok:false},{status:500});
          const previous=sent.find(item=>item.message_id===data.message_id);
          assert.ok(previous);
          previous.caption=data.caption;
          previous.markup=data.reply_markup;
        }
        else if (method === 'answerCallbackQuery') callbacks.push(data);
        else if (method === 'sendMessage') {
          sent.push({ method, ...data, message_id: ++messageId });
          return Response.json({ ok: true, result: { message_id: messageId } });
        }
        else sent.push({ method, ...data });
      }
      return Response.json({ ok: true, result: true });
    }
    if (hostname === 'api.openai.com') {
      const data = await request.json();
      modelRequests.push(pathname);
      sequence.push(pathname);
      if (pathname === '/v1/responses') {
        plans.push(data);
        if (data.text.format.name === 'personal_style' && styleResponse) return styleResponse();
        if (data.text.format.name === 'personal_style')
          return Response.json({output:[{type:'message',content:[{type:'output_text',text:JSON.stringify(analysis)}]}]});
        if(data.text.format.name==='purchase_review'){
          if(reviewMode==='quota')return Response.json({error:{code:'insufficient_quota',message:'secret detail'}},{status:429});
          return Response.json({output:[{type:'message',content:[{type:'output_text',text:JSON.stringify({
            wornByPerson:reviewMode==='blazer',
            decision:reviewMode==='buy'?'buy':reviewMode==='undecided'?'consider':'skip',
            reason:reviewMode==='blazer'?'גוון השמנת בהיר מדי ליד הפנים.':reviewMode==='measure'?'כדאי למדוד שוב':'הירוק יוצר ניגוד חזק ליד הפנים.',
            combination:'מתאים למכנסיים הכחולים ולנעליים השחורות.',
            similarName:reviewMode==='similar'?'סוודר זית':'',
            alternativeShade:['darker','pants'].includes(reviewMode)?'כחול נייבי':'',
            category:['blazer','blueCoat'].includes(reviewMode)?'coats':reviewMode==='unclear'?'unclear':reviewMode==='pants'?'pants':'sweaters',garment:reviewMode==='blueCoat'?'מעיל קפוצ׳ון כחול':reviewMode==='blazer'?'בלייזר שמנת':reviewMode==='pants'?'מכנסיים לבנים':'סוודר ירוק',
            similarId:reviewMode==='similar'?'sweater-1':reviewMode==='invented'?'absent':'',
          })}]}]});
        }
        const match = data.input[0].content.some((x) =>
          x.image_url?.includes('/inspirations/originals/'),
        );
        const plan = {
          excluded: match ? [] : ['pants-4'],
          looks: (match ? (noMatch ? [] : [1]) : [1, 2, 3]).map((n) => ({
            items: ['shirt-1', 'pants-' + (invalid ? 4 : n), 'shoes-1'],
            label: 'תיאור ' + n,
            ...(match ? {
              wearing: 'שרוולים מקופלים',
              hasOuterwear: inspirationMode!=='plain',
              outerwearId: ['plain','omitted'].includes(inspirationMode)?'':'coat-003',
            } : {}),
          })),
        };
        return Response.json({
          output: [
            {
              type: 'message',
              content: [{ type: 'output_text', text: JSON.stringify(plan) }],
            },
          ],
        });
      }
      if (pathname === '/v1/images/edits') {
        edits.push(data);
        if(data.images.length===1 && reviewMode==='extractionFail')
          return Response.json({},{status:503});
        if(data.size==='2304x768') return Response.json({data:[{b64_json:comparison.toString('base64')}]});
        if(reviewMode==='fail'&&data.images[1].image_url.startsWith('data:'))return Response.json({},{status:503});
        if (rejectExact && data.images.length === 2)
          return Response.json({}, { status: 500 });
        return Response.json({
          data: [{ b64_json: jpg(edits.length).toString('base64') }],
        });
      }
    }
    throw Error('Unexpected network call');
  },
});
const bucket = await worker.getR2Bucket('WARDROBE_BUCKET');
const read = async (key) => (await bucket.get(key)).json();
const put = (key, v) => bucket.put(key, JSON.stringify(v));
const base = await worker.ready;
async function post(path, body, token = bridge, status = 200) {
  const r = await fetch(new URL(path, base), {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + token },
    body,
  });
  const data = await r.json();
  assert.equal(r.status, status, JSON.stringify(data));
  return data;
}
const update = (text, fields = {}, token, status) =>
  post(
    'api/telegram',
    new URLSearchParams({
      text,
      update: String(++serial),
      type: 'private',
      user: owner,
      chat: owner,
      ...fields,
    }),
    token,
    status,
  );
const cb = (data, fields = {}) =>
  update('', {
    callback: String(serial),
    kind: 'private',
    actor: owner,
    destination: owner,
    bot,
    messageId: '1',
    data,
    ...fields,
  });
const grant = () =>
  post(
    'api/grants',
    JSON.stringify({ requestId: randomUUID() }),
    publisher,
    201,
  );
function form(batch) {
  const data = new FormData();
  data.append('batch', batch);
  for (let n = 1; n <= 3; n++) {
    data.append('label', 'לוק ' + n);
    data.append(
      'image',
      new Blob([jpg(n)], { type: 'image/jpeg' }),
      'outfit.jpg',
    );
  }
  return data;
}
const items = [
  'shirt-1',
  'pants-1',
  'pants-2',
  'pants-3',
  'pants-4',
  'shoes-1',
  'shirt-2',
].map((id) => {
  const category = id.startsWith('shirt') ? 'shirts' : id.split('-')[0];
  return {
    id,
    category,
    available: id !== 'shirt-2',
    description: id,
    image: 'wardrobe/' + category + '/' + id + '.jpg',
  };
});
async function openMenu(label = 'תמונה שלי') {
  const choice = sent
    .at(-1)
    .reply_markup.inline_keyboard.flat()
    .find((x) => x.text === label);
  await cb(choice.callback_data);
  return sent.at(-1).reply_markup.inline_keyboard.flat();
}
const albums = () => sent.filter((x) => x.method === 'sendMediaGroup');
const photos = () => sent.flatMap((x) =>
  x.method === 'sendMediaGroup' ? x.photos :
  ['sendPhoto', 'sendDocument'].includes(x.method) ? [x] : [],
);
const selectors = () => sent.filter((x) =>
  x.method === 'sendMessage' &&
  x.reply_markup?.inline_keyboard?.[0]?.[0]?.callback_data?.startsWith('a:'),
);
try {
  await put('archive/index.json', []);
  await put('wardrobe/catalog.json', { items });
  await bucket.put('profile/full-body.jpg', jpg(0));
  for (const item of items) await bucket.put(item.image, jpg(1));
  await test('private owner only, separate secrets, no result for wrong sender', async () => {
    for (const key of [admin, publisher, 'invalid'])
      await update('היום', {}, key, 401);
    await update('לוק: test', { type: 'group' });
    await update('היום', { user: '123' });
    await cb('p:1', { bot: '444' });
    assert.equal(sent.length + callbacks.length + plans.length, 0);
    await update('היום');
    assert.match(sent.pop().text, /עדיין/);
    await update('/start');
    assert.deepEqual(sent.pop().reply_markup.keyboard.flat(), [
      '👔 הלוקים של היום', '✨ לוק חדש', '👕 הארון שלי', '💡 השראה',
      '🧳 מזוודה', '🛍️ כדאי לקנות?',
    ]);
    await update('✨ לוק חדש');
    assert.equal(plans.length, 0);
    await update('מזוודה', { user: '123' });
    const before = sent.length;
    await update('🧳 מזוודה');
    assert.equal(sent.length, before + 1);
    assert.equal(sent.at(-1).reply_markup.inline_keyboard[0][0].url,
      'https://hagayo.github.io/WARDROBELY/?view=suitcase');
    await update('מזוודה');
    assert.equal(sent.at(-1).reply_markup.inline_keyboard[0][0].url,
      'https://hagayo.github.io/WARDROBELY/?view=suitcase');
    assert.equal(plans.length, 0);
    assert.equal(edits.length, 0);
  });
  const a = await grant(),
    b = await grant();
  await test('commit before delivery, no duplicate on replay or error', async () => {
    await post('api/looks', form(b.batch), a.token, 403);
    assert.equal(photos().length, 0);
    await post('api/looks', form(a.batch), a.token, 201);
    await post('api/looks', form(a.batch), a.token);
    assert.equal(photos().length, 3);
    for (const [i, photo] of photos().entries()) {
      assert.equal(photo.archive[0].batch, a.batch);
      assert.equal(photo.chat, owner);
      const original=jpg(i+1);
      const saved=await bucket.get('archive/'+a.batch+'/outfit-'+(i+1)+'.jpg');
      assert.deepEqual(Buffer.from(await saved.arrayBuffer()),original);
      const digit=await sharp(Buffer.from(albumMarks[i],'base64')).resize(48,48).toBuffer();
      const numbered=await sharp(original).composite([{input:digit,left:15,top:15}]).jpeg({quality:90}).toBuffer();
      assert.deepEqual(photo.bytes, numbered);
      assert.notDeepEqual(photo.bytes,original);
      assert.equal(photo.caption, (i + 1) + '. לוק ' + (i + 1));
    }
    assert.equal(albums().length, 1);
    assert.equal(selectors().length, 1);
    assert.equal(selectors()[0].reply_markup.inline_keyboard.length, 1);
    assert.deepEqual(selectors()[0].reply_markup.inline_keyboard[0].map(x => x.text), ['♡ 1', '♡ 2', '♡ 3']);
    assert.ok(sent.indexOf(albums()[0]) < sent.indexOf(selectors()[0]));
    broken = true;
    await post('api/looks', form(b.batch), b.token, 201);
    broken = false;
    assert.equal((await read('archive/index.json')).length, 2);
    await update('היום');
    assert.equal(photos().length, 9);
    assert.equal(albums().length, 3);
    assert.equal(selectors().length, 3);
  });
  await test('no publication or Telegram on invalid photos or a reservation conflict', async () => {
    const t = await grant(),
      size = photos().length;
    const f = form(t.batch);
    f.delete('image');
    await post('api/looks', f, t.token, 400);
    await bucket.put('internal/' + t.batch + '.json', 'occupied');
    await post('api/looks', form(t.batch), t.token, 409);
    assert.equal(photos().length, size);
    assert.ok(
      !(await read('archive/index.json')).some((x) => x.batch === t.batch),
    );
  });
  await test('album selection sync, legacy ratings and forged ID rejected', async () => {
    const groupA = selectors()[0], groupB = selectors()[1], groupARepeat = selectors()[2];
    const buttons = (message_id) =>
      sent.findLast(
        (x) =>
          x.method === 'editMessageReplyMarkup' && x.message_id === message_id,
      ).reply_markup.inline_keyboard[0];
    const tap = (group, i) =>
      cb(group.reply_markup.inline_keyboard[0][i].callback_data, {
        messageId: String(group.message_id),
      });
    // An old message keeps the same callback contract as 5.7.
    const oldMessage = 777;
    await cb('r:' + a.batch + ':1:1', { messageId: String(oldMessage) });
    await cb('r:' + a.batch + ':1:5', { messageId: String(oldMessage) });
    assert.equal(buttons(oldMessage)[4].text, '✓5');
    await tap(groupA, 0);
    assert.equal(buttons(groupA.message_id)[0].text, '♥ 1');
    assert.equal(buttons(groupARepeat.message_id)[0].text, '♥ 1');
    assert.equal(buttons(oldMessage)[5].text, '♥');
    await tap(groupB, 1);
    assert.equal(buttons(groupA.message_id)[0].text, '♡ 1');
    assert.equal(buttons(groupARepeat.message_id)[0].text, '♡ 1');
    assert.equal(buttons(oldMessage)[5].text, '♡');
    assert.equal(buttons(groupB.message_id)[1].text, '♥ 2');
    assert.equal(buttons(groupB.message_id)[1].style, 'danger');
    await cb('a:2000-01-01-01:2');
    assert.match(callbacks.at(-1).text, /כבר לא/);
    const count = selectors().length;
    await update('היום');
    const repeat = selectors().slice(count);
    assert.equal(repeat[0].reply_markup.inline_keyboard[0][1].text, '♥ 2');
    assert.equal(repeat[1].reply_markup.inline_keyboard[0][0].text, '♡ 1');
    await cb('s:' + a.batch + ':1', { messageId: String(oldMessage) });
    assert.equal(buttons(repeat[0].message_id)[1].text, '♡ 2');
    assert.equal(buttons(repeat[1].message_id)[0].text, '♥ 1');
    await tap(repeat[0], 1);
    assert.equal(buttons(repeat[1].message_id)[0].text, '♡ 1');
    assert.equal(
      (await fetch(new URL('internal/telegram-look-messages.json', base)))
        .status,
      404,
    );
    assert.equal((await read('ratings.json')).length, 1);
    assert.equal((await read('ratings.json'))[0].rating, 5);
    const choices = await read('selections.json');
    assert.equal(choices.length, 1);
    assert.equal(choices[0].batch, b.batch);
    assert.equal(choices[0].outfit, 2);
  });
  await test('API at most once per update, laundry scoped, current publish pipeline', async () => {
    const start = photos().length;
    await Promise.all(
      [1, 2].map(() => update('לוק: קריר בערב, המעיל האדום אבד והמכנסיים בכביסה', { update: '999999' })),
    );
    assert.equal(plans.length, 1);
    const context = JSON.parse(plans[0].input[0].content[0].text);
    assert.match(context.request, /קריר בערב/);
    assert.match(context.request, /המעיל האדום אבד/);
    assert.equal(context.history.todayLooks.length, 6);
    assert.ok(context.history.todayLooks.includes('לוק 1'));
    assert.match(plans[0].instructions, /שכבות חמות/);
    assert.match(plans[0].instructions, /פריט שאבד/);
    assert.equal(edits.length, 3);
    assert.equal(photos().length, start + 3);
    for (const edit of edits) {
      assert.equal(edit.output_compression, 90);
      assert.equal(edit.output_format, 'jpeg');
      assert.equal(edit.images.length, 4);
      assert.ok(edit.images.every((x) => !x.image_url.includes('pants-4')));
    }
    assert.deepEqual((await read('wardrobe/catalog.json')).items, items);
    assert.ok(
      !JSON.stringify(await read('archive/index.json')).includes('בכביסה'),
    );
    invalid = true;
    await update('לוק: בקשה', {}, bridge, 502);
    assert.equal(edits.length, 3);
    invalid = false;
  });
  await test('100 paid requests per Israeli calendar month, including failed attempts', async () => {
    const health = await (await fetch(new URL('health', base))).json();
    assert.equal(health.monthlyRequestLimit, 100);
    const key = 'internal/telegram-paid.json';
    const prior = await read(key);
    // One success and one failed attempt. Simulate 97 earlier requests this
    // month without generating 97 archived look batches on a single day.
    assert.equal(Object.keys(prior).length, 2);
    for (let i = 0; i < 97; i++) prior['prior-' + i] = iso.slice(0, 7);
    await put(key, prior);
    const before = plans.length, images = edits.length;
    // Two distinct updates compete for slot 100. Only one reaches the model.
    await Promise.all([update('לוק: ערב'), update('לוק: חגיגה')]);
    assert.equal(plans.length, before + 1);
    assert.equal(edits.length, images + 3);
    await update('לוק: מעבר למכסה');
    assert.equal(plans.length, before + 1);
    assert.equal(edits.length, images + 3);
    assert.match(sent.at(-1).text, /מכסה של 100/);
    const ledger = await read(key);
    assert.equal(Object.keys(ledger).length, 100);
    assert.ok(Object.values(ledger).every((x) => x === iso.slice(0, 7)));
    // Simulate crossing a month boundary without changing the system clock.
    await put(
      key,
      Object.fromEntries(Object.keys(ledger).map((x) => [x, '2000-01'])),
    );
    await update('לוק: ניסיון חוזר', { update: '999999' });
    assert.equal(plans.length, before + 1);
    await update('לוק: חודש חדש');
    assert.equal(plans.length, before + 2);
    assert.equal(edits.length, images + 6);
  });
  const inspirations = 'inspirations/originals/index.json',
    tryons = 'inspirations/tryons/index.json';
  const publicRows = async (key) => {
    const res = await fetch(new URL(key, base));
    assert.equal(res.status, 200);
    return res.json();
  };
  async function inspirationMenu() {
    await update('private caption', {
      photoId: 'ref',
      sourceMessage: String(serial),
    });
    return openMenu('תמונת השראה');
  }
  await test('switch upload type, cancel or reject a stale paid button without calls or publication', async () => {
    const calls = edits.length;
    const options = await inspirationMenu();
    assert.equal(options.length, 5);
    await cb(options[3].callback_data);
    await cb(options[0].callback_data);
    await openMenu();
    await cb(sent.at(-1).reply_markup.inline_keyboard.at(-1)[1].callback_data);
    await cb(options[2].callback_data);
    assert.deepEqual(await publicRows(inspirations), []);
    assert.equal(edits.length, calls);
  });
  await test('both versions share one original and one paid slot, even after duplicate callbacks', async () => {
    const n = edits.length,
      p = plans.length,
      d = photos().length;
    const before = Object.keys(
      await read('internal/telegram-paid.json'),
    ).length;
    const requestsBefore = modelRequests.length;
    const options = await inspirationMenu();
    const button = options[2].callback_data;
    const pending = await read('internal/telegram-uploads.json');
    await Promise.all([cb(button), cb(button)]);
    await put('internal/telegram-uploads.json', pending);
    await cb(button);
    assert.equal(edits.length, n + 2);
    assert.equal(plans.length, p + 1);
    assert.equal(photos().length, d + 2);
    assert.deepEqual(modelRequests.slice(requestsBefore).sort(),
      ['/v1/images/edits','/v1/images/edits','/v1/responses']);
    assert.equal(
      Object.keys(await read('internal/telegram-paid.json')).length,
      before + 1,
    );
    const originals = await publicRows(inspirations);
    const exact = await publicRows(tryons);
    const similar = (await publicRows('archive/index.json')).filter(
      (r) => r.source === 'inspiration_closet',
    );
    assert.deepEqual(
      [originals.length, exact.length, similar.length],
      [1, 1, 1],
    );
    const id = originals[0].inspirationId;
    assert.ok(id);
    assert.equal(exact[0].inspirationId, id);
    assert.equal(exact[0].source, 'inspiration_exact');
    assert.equal(similar[0].inspirationId, id);
    assert.deepEqual(similar[0].outfits, [1]);
    assert.equal((await fetch(new URL(originals[0].image, base))).status, 200);
    assert.equal((await fetch(new URL(exact[0].image, base))).status, 200);
    assert.ok(!JSON.stringify(originals).includes('private caption'));
    const renders = edits
      .slice(n)
      .sort((a, b) => a.images.length - b.images.length);
    assert.equal(renders[0].images.length, 2);
    assert.ok(renders[0].images[1].image_url.endsWith(originals[0].image));
    assert.equal(renders[1].images.length, 4);
    assert.ok(
      !renders[1].images.some((x) => x.image_url.includes('/inspirations/')),
    );
    assert.match(renders[1].prompt, /שרוולים מקופלים/);
  });
  await test('exact alone skips styling and archive, similar alone skips try-ons', async () => {
    const p = plans.length,
      n = edits.length;
    const before = await publicRows('archive/index.json');
    await cb((await inspirationMenu())[0].callback_data);
    assert.equal(plans.length, p);
    assert.deepEqual(await publicRows('archive/index.json'), before);
    const rooms = await publicRows(tryons);
    assert.equal(rooms.length, 2);
    await cb((await inspirationMenu())[1].callback_data);
    assert.equal(plans.length, p + 1);
    assert.equal(edits.length, n + 2);
    assert.deepEqual(await publicRows(tryons), rooms);
    assert.equal(
      (await publicRows('archive/index.json')).length,
      before.length + 1,
    );
  });
  await test('partial generation saves the surviving version in either direction', async () => {
    const n = edits.length;
    const rooms = await publicRows(tryons);
    rejectExact = true;
    await cb((await inspirationMenu())[2].callback_data);
    rejectExact = false;
    assert.deepEqual(await publicRows(tryons), rooms);
    const before = await publicRows('archive/index.json');
    assert.equal(
      before[0].inspirationId,
      (await publicRows(inspirations))[0].inspirationId,
    );
    assert.match(sent.at(-1).text, /נכשלה/);
    noMatch = true;
    await cb((await inspirationMenu())[2].callback_data);
    noMatch = false;
    assert.equal(edits.length, n + 3);
    assert.deepEqual(await publicRows('archive/index.json'), before);
    assert.equal((await publicRows(tryons)).length, rooms.length + 1);
    assert.match(sent.at(-1).text, /לא נמצאה/);
  });
  await test('inspiration: deliver the selected jacket render directly and check availability before generation',async()=>{
    const catalog=await read('wardrobe/catalog.json');
    const coat={id:'coat-003',category:'coats',image:'wardrobe/coats/coat-003.jpg',
      description:'black nylon nike windbreaker yellow swoosh',available:true};
    try {
      await put('wardrobe/catalog.json',{...catalog,items:[...items,coat]});
      inspirationMode='jacket';
      const start=modelRequests.length, sentBefore=photos().length;
      await cb((await inspirationMenu())[1].callback_data);
      const selected=edits.at(-1).images.map(x=>x.image_url).slice(1);
      assert.ok(selected[0].endsWith(coat.image));
      assert.ok(selected.some(url=>url.endsWith('shirt-1.jpg')));
      assert.deepEqual(modelRequests.slice(start),['/v1/responses','/v1/images/edits']);
      assert.equal(photos().length,sentBefore+1);
      assert.deepEqual(photos().at(-1).bytes,jpg(edits.length));
      const before=await publicRows('archive/index.json'), n=edits.length, delivered=photos().length;
      assert.equal(before[0].inspirationId,(await publicRows(inspirations))[0].inspirationId);
      const stored=await bucket.get('archive/'+before[0].batch+'/outfit-1.jpg');
      assert.deepEqual(Buffer.from(await stored.arrayBuffer()),jpg(n));
      for (const mode of ['omitted','unavailable']){
        inspirationMode=mode;
        if(mode==='unavailable')await put('wardrobe/catalog.json',{...catalog,items:[...items,{...coat,available:false}]});
        await cb((await inspirationMenu())[1].callback_data);
        assert.deepEqual(await publicRows('archive/index.json'),before);
        assert.equal(photos().length,delivered);
      }
      assert.equal(edits.length,n);
    } finally {
      inspirationMode='plain';
      await put('wardrobe/catalog.json',catalog);
    }
  });
  await test('independent 30-photo caps, concurrent updates and no time expiry', async () => {
    for (const kind of ['originals', 'tryons']) {
      const root = 'inspirations/' + kind + '/';
      const rows = Array.from({ length: 30 }, (_, n) => ({
        inspirationId: 'old' + n,
        createdAt: '2000-01-01',
        image: root + n + '.jpg',
      }));
      await put(root + 'index.json', rows);
      for (const n of [0, 28, 29]) await bucket.put(rows[n].image, jpg(n));
    }
    const first = await inspirationMenu(),
      second = await inspirationMenu();
    await Promise.all([
      cb(first[0].callback_data),
      cb(second[1].callback_data),
    ]);
    const originals = await publicRows(inspirations);
    const rooms = await publicRows(tryons);
    assert.deepEqual([originals.length, rooms.length], [30, 30]);
    assert.equal(new Set(originals.map((row) => row.image)).size, 30);
    assert.equal(originals.at(-1).inspirationId, 'old27');
    assert.equal(rooms.at(-1).inspirationId, 'old28');
    assert.equal(await bucket.head('inspirations/originals/28.jpg'), null);
    assert.ok(await bucket.head('inspirations/tryons/28.jpg'));
    assert.equal(await bucket.head('inspirations/tryons/29.jpg'), null);
    assert.ok(await bucket.head('inspirations/originals/0.jpg'));
  });
  async function purchaseChoice(){
    await update('private caption',{photoId:'ref',sourceMessage:String(serial)});
    const options = await openMenu('כדאי לקנות?');
    assert.deepEqual(options.map(x => x.text), ['שמירה', 'כדאי לי?']);
    return options[1].callback_data;
  }
  const reviewIndex='purchases/index.json';
  await test('purchase: one fitting, negative private until liked, owner only, gallery grant scoped to reviews, no wardrobe/archive change',async()=>{
    const before=await read('wardrobe/catalog.json'), archive=await read('archive/index.json');
    const n=edits.length,p=plans.length;
    assert.deepEqual(await publicRows(reviewIndex),[]);
    const choice=await purchaseChoice();
    await cb(choice,{actor:'123'});
    assert.equal(plans.length,p);
    await Promise.all([cb(choice),cb(choice)]);
    assert.equal(plans.length,p+1);
    assert.equal(edits.length,n+1);
    assert.equal(edits.at(-1).n,1);
    assert.equal(edits.at(-1).images.length,2+before.items.filter(x=>x.available).length);
    const source=edits.at(-1).images[1].image_url;
    const urls=req=>req.input[0].content.filter(x=>x.type==='input_image').map(x=>x.image_url);
    const wearer=edits.at(-1).images[0].image_url;
    const wardrobe=before.items.filter(x=>x.available).map(x=>new URL('/'+x.image,wearer).href);
    assert.deepEqual(urls(plans.at(-1)),[wearer,'data:image/jpeg;base64,'+jpg(edits.length).toString('base64'),...wardrobe]);
    assert.deepEqual(plans.at(-1).input.at(-1).content.filter(x=>x.type==='input_image').map(x=>x.image_url),[source]);
    const selected=edits.at(-1).images.slice(2).map(x=>x.image_url);
    assert.deepEqual(selected.slice().sort(),wardrobe.slice().sort());

    assert.deepEqual(photos().at(-1).bytes,jpg(edits.length));
    assert.match(edits.at(-1).images[1].image_url,/^data:image\/jpeg;base64,/);
    assert.ok(!JSON.stringify(plans.at(-1)).includes('private caption'));
    assert.deepEqual(await publicRows(reviewIndex), []);
    const state = await read(reviewIndex);
    assert.equal(state.version, 2);
    assert.deepEqual(state.favorites, []);
    const [row] = state.pending;
    assert.equal(row.verdict,'לא כדאי לקנות');
    assert.equal(row.liked,false);
    for(const k of [row.original,row.tryon])assert.equal((await fetch(new URL(k,base))).status,404);
    assert.deepEqual(await read('wardrobe/catalog.json'),before);
    assert.deepEqual(await read('archive/index.json'),archive);
    const photo=photos().at(-1);
    assert.equal(photo.caption,'לא כדאי לקנות · סוודר ירוק\n\nהירוק יוצר ניגוד חזק ליד הפנים.\nמתאים למכנסיים הכחולים ולנעליים השחורות.\nלא נמצא פריט דומה בארון הזמין.');
    assert.deepEqual(photo.markup.inline_keyboard.flat().map(x=>x.text), ['❤️ אהבתי','🛍️ קניתי']);
    const [[heart,buy]]=photo.markup.inline_keyboard;
    assert.equal(buy.callback_data,'buy:'+row.id);
    await cb(heart.callback_data,{actor:'123'});
    assert.deepEqual(await publicRows(reviewIndex), []);
    await cb(heart.callback_data);
    await cb(heart.callback_data);
    assert.equal((await publicRows(reviewIndex))[0].liked,true);
    for(const k of [row.original,row.tryon])assert.equal((await fetch(new URL(k,base))).status,200);
    await update('בגדים שאהבתי');
    const link = sent.at(-1).reply_markup.inline_keyboard[0][0];
    const ticket=new URLSearchParams(new URL(link.url).hash.slice(1)).get('reviews');
    assert.ok(ticket&&!JSON.stringify(row).includes(ticket));
    const patch=async(token,data)=>fetch(new URL('api/purchases/'+row.id+'/like',base),{method:'PATCH',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(data)});
    for(const key of [publisher,bridge,'bad',ticket+'a',(await grant()).token])assert.equal((await patch(key,{liked:false})).status,401);
    assert.equal((await patch(ticket,{liked:false,advice:'changed'})).status,400);
    assert.equal((await patch(ticket,{liked:false})).status,200);
    assert.deepEqual(await publicRows(reviewIndex), []);
    await post('api/looks',form(iso+'-01'),ticket,401);
    await cb(choice);
    assert.equal(edits.length,n+1);
  });
  await test('purchase: no analysis before successful generation and delivery',async()=>{
    const before=await read(reviewIndex);
    try {
      for (const mode of ['noDelivery','fail']){
        reviewMode=mode;
        const start=modelRequests.length;
        await cb(await purchaseChoice());
        assert.deepEqual(modelRequests.slice(start),['/v1/images/edits']);
        assert.match(sent.at(-1).text,mode==='fail'?/יצירת ההדמיה נכשלה/:/שליחת ההדמיה לא אושרה/);
      }
      assert.deepEqual(await read(reviewIndex),before);
    } finally { reviewMode='skip'; }
  });
  await test('purchase: analysis and caption failures leave the delivered photo visible',async()=>{
    try {
      for (const mode of ['unclear','quota','captionFail']){
        reviewMode=mode;
        const n=photos().length;
        await cb(await purchaseChoice());
        assert.equal(photos().length,n+1);
        const photo=photos().at(-1);
        assert.deepEqual(photo.bytes,jpg(edits.length));
        if(mode==='captionFail'){
          assert.match(sent.at(-2).text,/סוודר ירוק/);
        } else {
          assert.match(photo.caption, mode==='quota'?/מכסת החשבון/:/לא התקבלה המלצה/);
          assert.doesNotMatch(photo.caption,/secret detail/);
          assert.equal(photo.markup.inline_keyboard.flat().length,2);
        }
      }
    } finally { reviewMode='skip'; }
  });
  await test('purchase: edit, deliver to Telegram, analyze and update the same caption',async()=>{
    const count=photos().length, n=sequence.length;
    try {
      reviewMode='blazer';
      await cb(await purchaseChoice());
      assert.deepEqual(sequence.slice(n),['/v1/images/edits',['sendPhoto',''],'/v1/responses','editMessageCaption']);
      const refs=edits.at(-1).images.map(x=>x.image_url);
      assert.ok(refs[0].endsWith('profile/full-body.jpg'));
      const source=Buffer.from(refs[1].split(',')[1],'base64');
      assert.deepEqual(await sharp(source).raw().toBuffer(),await sharp(garmentBytes).raw().toBuffer());
      assert.equal(source.includes('private camera'),false);
      assert.deepEqual(refs.slice(2,5).map(x=>x.split('/').pop()),['shirt-1.jpg','pants-1.jpg','shoes-1.jpg']);
      assert.equal(photos().length,count+1);
      assert.deepEqual(photos().at(-1).bytes,jpg(edits.length));
      assert.match(photos().at(-1).caption,/בלייזר שמנת/);
      assert.equal(photos().at(-1).markup.inline_keyboard.flat().length,2);
      assert.equal((await read(reviewIndex)).pending[0].category,'coats');
      assert.deepEqual(await publicRows(reviewIndex),[]);
    } finally { reviewMode='skip'; }
  });
  await test('purchase: a wrong blue coat prediction cannot change the product or the rendering request',async()=>{
    const catalog=await read('wardrobe/catalog.json');
    const coat={id:'coat-blue',category:'coats',available:true,description:'blue hooded coat',image:'wardrobe/coats/blue.jpg'};
    const start=modelRequests.length;
    try {
      await put('wardrobe/catalog.json',{...catalog,items:[...catalog.items,coat]});
      reviewMode='blazer';
      await cb(await purchaseChoice());
      const expected=edits.at(-1);
      reviewMode='blueCoat';
      await cb(await purchaseChoice());
      const [context,product]=plans.at(-1).input;
      assert.ok(context.content.some(x=>x.image_url?.endsWith(coat.image)));
      assert.deepEqual(product.content.filter(x=>x.image_url).map(x=>x.image_url),[expected.images[1].image_url]);
      assert.deepEqual(edits.at(-1),expected);
      assert.ok(!expected.images.some(x=>x.image_url.endsWith(coat.image)));
      assert.deepEqual(modelRequests.slice(start),['/v1/images/edits','/v1/responses','/v1/images/edits','/v1/responses']);
      assert.deepEqual(photos().at(-1).bytes,jpg(edits.length));
    } finally { reviewMode='skip'; await put('wardrobe/catalog.json',catalog); }
  });
  await test('purchase: gallery outage still delivers the generated bytes without unusable actions',async()=>{
    const before=await read(reviewIndex), n=photos().length;
    try {
      await put(reviewIndex,{version:999});
      await cb(await purchaseChoice());
      assert.equal(photos().length,n+1);
      assert.deepEqual(photos().at(-1).bytes,jpg(edits.length));
      assert.deepEqual(photos().at(-1).markup.inline_keyboard,[]);
      assert.match(sent.at(-1).text,/השמירה לא אושרה/);
    } finally { await put(reviewIndex,before); }
  });
  await test('purchase: buyer verdict, real closet alternative and rejection of uncertain or invented answers',async()=>{
    const catalog=await read('wardrobe/catalog.json');
    const sweater={id:'sweater-1',category:'sweaters',available:true,image:'wardrobe/sweaters/olive.jpg'};
    await put('wardrobe/catalog.json',{...catalog,items:[...catalog.items,sweater]});
    try {
      reviewMode='similar';
      await cb(await purchaseChoice());
      assert.match(photos().at(-1).caption,/כבר יש לך פריט דומה - סוודר זית/);
      assert.ok(plans.at(-1).input[0].content.some(x=>x.image_url?.endsWith(sweater.image)));
      assert.ok(edits.at(-1).images.some(x=>x.image_url.endsWith(sweater.image)));
      reviewMode='buy';
      await cb(await purchaseChoice());
      assert.match(photos().at(-1).caption,/^כדאי לקנות · סוודר ירוק/);
      const n=photos().length;
      reviewMode='invented';
      await cb(await purchaseChoice());
      assert.equal(photos().length,n+1);
      assert.match(photos().at(-1).caption,/ניתוח הבגד נכשל/);
      for(const mode of ['undecided','measure']){
        reviewMode=mode;
        await cb(await purchaseChoice());
        assert.match(photos().at(-1).caption,/לא התקבלה המלצה/);
        assert.deepEqual(photos().at(-1).bytes,jpg(edits.length));
      }
      assert.equal(photos().length,n+3);
    } finally {
      reviewMode='skip';
      await put('wardrobe/catalog.json',catalog);
    }
  });
  await test('purchase: suggest a shade only for a visibly better upper-body color',async()=>{
    try {
      for(const mode of ['darker','flattering','pants']){
        reviewMode=mode;
        const n=photos().length;
        await cb(await purchaseChoice());
        assert.equal(photos().length,n+1);
        const caption=photos().at(-1).caption;
        assert.equal(caption.includes('כחול נייבי'),mode==='darker');
        assert.equal((await read(reviewIndex)).pending[0].advice.includes('כחול נייבי'),mode==='darker');
      }
    } finally { reviewMode='skip'; }
  });
  await test('purchase: cap reference count and retain category diversity in a large closet',async()=>{
    const catalog=await read('wardrobe/catalog.json');
    try {
      const shirts=Array.from({length:24},(_,i)=>({...items[0],id:'top'+i,image:'wardrobe/shirts/top'+i+'.jpg'}));
      await put('wardrobe/catalog.json',{...catalog,items:[...shirts,...catalog.items]});
      await cb(await purchaseChoice());
      const refs=edits.at(-1).images;
      assert.equal(refs.length,16);
      assert.ok(refs.some(x=>x.image_url.includes('/shoes/')));
      assert.ok(refs.some(x=>x.image_url.includes('/pants/')));
      assert.deepEqual(await publicRows(reviewIndex),[]);
    } finally { await put('wardrobe/catalog.json',catalog); }
  });
  await test('button first: save original once, open gallery and consume no quota', async () => {
    const counts = [plans.length, edits.length, cutouts.length];
    const usage = await read('internal/telegram-paid.json');
    await update('🛍️ כדאי לקנות?');
    const ask = sent.at(-1);
    assert.match(ask.text, /שלח תמונה/);
    await update('', { photoId:'shirt', sourceMessage:String(serial), user:'123' });
    await update('', { photoId:'shirt', sourceMessage:String(serial) });
    const options = sent.at(-1).reply_markup.inline_keyboard.flat();
    assert.deepEqual(options.map(x => x.text), ['שמירה','כדאי לי?']);
    const [save, check] = options.map(x => x.callback_data);
    await Promise.all([cb(save), cb(save)]);
    const link = sent.at(-1).reply_markup.inline_keyboard[0][0];
    assert.equal(new URL(link.url).search, '?view=liked');
    assert.equal(link.text, 'בגדים שאהבתי');
    await cb(check);
    const rows = await publicRows(reviewIndex);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].liked, true);
    assert.ok(!rows[0].tryon && !rows[0].advice);
    const response = await fetch(new URL(rows[0].original, base));
    assert.equal(response.status, 200);
    assert.equal(Buffer.from(await response.arrayBuffer()).includes('private camera'), false);
    assert.deepEqual(await read('internal/telegram-paid.json'), usage);
    assert.deepEqual([plans.length, edits.length, cutouts.length], counts);
  });
  await test('closet and inspiration prompts replace pending shopping without paid calls', async () => {
    const count = plans.length;
    await update('כדאי לקנות?');
    const cancel = sent.at(-1).reply_markup.inline_keyboard[0][1].callback_data;
    await update('💡 השראה');
    await cb(cancel);
    await update('', { photoId:'ref', sourceMessage:String(serial) });
    assert.match(sent.at(-1).reply_markup.inline_keyboard[0][0].text, /בלוק המקורי/);
    await update('👕 הארון שלי');
    await cb(sent.at(-1).reply_markup.inline_keyboard.flat().find(x=>x.text==='📷 הוספת פריט').callback_data);
    await update('', { photoId:'ref', sourceMessage:String(serial) });
    const options = sent.at(-1).reply_markup.inline_keyboard.flat();
    assert.equal(options.length, 8);
    assert.equal(options[0].text, 'חולצה');
    assert.ok(!options.some(x=>x.text.includes('לוק')));
    await cb(options.at(-1).callback_data);
    await update('', { photoId:'ref', sourceMessage:String(serial) });
    const legacy = sent.at(-1).reply_markup.inline_keyboard[1][0].callback_data.replace(':shop', ':purchase');
    await cb(legacy);
    await cb(legacy);
    assert.equal(plans.length, count);
  });
  await test('purchase: purge both evicted photos at 30, never publish unindexed files',async()=>{
    const rows=Array.from({length:30},(_,i)=>{
      const id=String(i).padStart(24,'0');
      return {id,original:'purchases/'+id+'/original.jpg',tryon:'purchases/'+id+'/tryon.jpg',liked:true};
    });
    await put(reviewIndex,rows);
    const last=rows.at(-1);
    for(const k of [last.original,last.tryon])await bucket.put(k,jpg(1));
    await cb(await purchaseChoice());
    assert.deepEqual((await publicRows(reviewIndex)).map(x=>x.id),rows.map(x=>x.id));
    assert.ok(await bucket.head(last.original));
    const favorite = photos().at(-1).markup.inline_keyboard[0][0].callback_data;
    await cb(favorite);
    const kept=await publicRows(reviewIndex);
    assert.equal(kept.length,30);
    assert.equal(kept[1].id,rows[0].id);
    for(const k of [last.original,last.tryon]){
      assert.equal(await bucket.head(k),null);
      await bucket.put(k,jpg(1));
      assert.equal((await fetch(new URL(k,base))).status,404);
    }
  });
  await test('closet deletion requires confirmation, cancel preserves image', async () => {
    await update('👕 הארון שלי');
    await cb(sent.at(-1).reply_markup.inline_keyboard[0][0].callback_data);
    await cb('remove:shirt-1');
    await cb('cancel:shirt-1');
    assert.ok(await bucket.head(items[0].image));
    await cb('remove:shirt-1');
    await cb('yes:shirt-1');
    assert.equal(await bucket.head(items[0].image), null);
    assert.equal(
      (await read('wardrobe/catalog.json')).items.length,
      items.length - 1,
    );
  });
  await test('private chat uploads only; no wardrobe token, external link or generation', async () => {
    const operations = plans.length,
      previousDownloads = downloads.length;
    await update('📷 הוספת פריט');
    assert.match(sent.at(-1).text, /JPG/);
    await cb(sent.at(-1).reply_markup.inline_keyboard[0][0].callback_data);
    const before = sent.length;
    await update('', {
      user: '123',
      chat: '123',
      sourceMessage: '49',
      photoId: 'photo',
    });
    await update('', { type: 'group', sourceMessage: '50', photoId: 'photo' });
    assert.equal(sent.length, before);
    const photo = { sourceMessage: '51', photoId: 'photo', update: '44441' };
    await update('לוק: טקסט פרטי', photo);
    assert.equal(sent.length, before + 1);
    const prompt = sent.at(-1);
    assert.equal(prompt.reply_parameters.message_id, 51);
    assert.deepEqual(
      prompt.reply_markup.inline_keyboard.flat().map((x) => x.text),
      ['תמונה שלי', 'תמונת השראה', 'כדאי לקנות?', 'ביטול'],
    );
    const choices = await openMenu();
    assert.equal(choices.length, 10);
    assert.ok(choices.some(x => x.text === 'אביזרים' && x.callback_data.endsWith(':accessories')));
    assert.ok(choices.every((x) => Buffer.byteLength(x.callback_data) <= 64));
    assert.equal(downloads.length, previousDownloads);
    await update('', photo);
    assert.equal(sent.length, before + 2);
    await cb(choices[0].callback_data, { actor: '123' });
    assert.equal(downloads.length, previousDownloads);
    const count = (await read('wardrobe/catalog.json')).items.length;
    await Promise.all([
      cb(choices[0].callback_data),
      cb(choices[0].callback_data),
    ]);
    await cb(choices[2].callback_data);
    const list = (await read('wardrobe/catalog.json')).items;
    assert.equal(list.length, count + 1);
    assert.equal(downloads.length, previousDownloads + 1);
    assert.equal(plans.length, operations);
    assert.equal(list.at(-1).category, 'shirts');
    assert.equal(list.at(-1).id, 'shirt-003');
    assert.equal(list.at(-1).image, 'wardrobe/shirts/shirt-003.jpg');
    assert.equal(list.at(-1).available, true);
    assert.ok(!JSON.stringify(list).includes('טקסט פרטי'));
    const stored = await fetch(new URL(list.at(-1).image, base));
    assert.equal(stored.status, 200);
    const clean = Buffer.from(await stored.arrayBuffer());
    const meta = await sharp(clean).metadata();
    assert.equal(meta.width, 120);
    assert.equal(meta.height, 80);
    assert.equal(meta.orientation, undefined);
    assert.ok(!clean.includes(Buffer.from('private camera')));
    const pixels=await sharp(clean).raw().toBuffer();
    assert.ok(pixels.subarray(0,3).every(n=>n>=248));
    const center=(40*120+60)*3;
    assert.ok(pixels[center+2]>200 && pixels[center]<70);
    assert.ok(!cutouts.at(-1).includes(Buffer.from('private camera')));
    assert.equal(
      (await fetch(new URL('internal/telegram-uploads.json', base))).status,
      404,
    );
    assert.ok(
      !JSON.stringify(await read('internal/telegram-uploads.json')).includes(
        'photo',
      ),
    );
  });
  await test('JPEG documents, multiple photos and cancellation remain independent', async () => {
    const before = (await read('wardrobe/catalog.json')).items.length;
    const count = downloads.length;
    await update('', {
      documentId: 'document',
      documentMime: 'image/jpeg',
      sourceMessage: '52',
    });
    const options = await openMenu();
    await update('', { photoId: 'second', sourceMessage: '53' });
    const second = await openMenu();
    await cb(second.at(-1).callback_data);
    await cb(second[2].callback_data);
    assert.equal(downloads.length, count);
    await cb(options.find((o) => o.text === 'מכנסיים קצרים').callback_data);
    const list = (await read('wardrobe/catalog.json')).items;
    assert.equal(list.length, before + 1);
    assert.equal(list.at(-1).category, 'pants');
    assert.equal(list.at(-1).shorts, true);
    assert.equal(list.at(-1).id, 'pants-005');
    assert.equal(downloads.at(-1), 'documents/document.jpg');
    assert.equal((await bucket.get(list.at(-1).image)).size > 100, true);
  });
  await test('Telegram and web share a sequence, even if a Telegram success needs a retry', async () => {
    const ledger = 'internal/telegram-uploads.json';
    const key = 'wardrobe/catalog.json';
    const before = (await read(key)).items.length;
    await update('', { photoId: 'third', sourceMessage: '58' });
    const choice = (await openMenu())[1].callback_data;
    const pending = await read(ledger);
    const body = new FormData();
    body.set('category', 'sweaters');
    body.set(
      'image',
      new Blob([garmentBytes], { type: 'image/jpeg' }),
      'item.jpg',
    );
    await Promise.all([cb(choice), post('api/items', body, admin, 201)]);
    const saved = await read(key);
    assert.equal(saved.items.length, before + 2);
    assert.deepEqual(
      saved.items
        .slice(before)
        .map((x) => x.id)
        .sort(),
      ['sweater-001', 'sweater-002'],
    );
    assert.ok(!JSON.stringify(saved).includes(choice.split(':')[1]));
    // Simulate loss of the completion acknowledgement after the catalog commit.
    await put(ledger, pending);
    await cb(choice);
    assert.deepEqual(await read(key), saved);
    assert.equal(
      (await bucket.list({ prefix: 'wardrobe/sweaters/' })).objects.length,
      2,
    );
  });
  await test('invalid and oversized uploads cannot change the catalog', async () => {
    const before = await read('wardrobe/catalog.json');
    await update('', {
      documentId: 'bad',
      documentMime: 'image/png',
      sourceMessage: '54',
    });
    assert.match(sent.at(-1).text, /JPG/);
    await update('', {
      documentId: 'big',
      documentMime: 'image/jpeg',
      documentSize: '14000000',
      sourceMessage: '55',
    });
    assert.match(sent.at(-1).text, /12MB/);
    const count = downloads.length;
    for (const file of ['bad', 'big', 'malformed']) {
      await update('', { photoId: file, sourceMessage: '56' });
      await cb((await openMenu())[0].callback_data);
      assert.match(sent.at(-1).text, /JPG|12MB/);
    }
    assert.equal(downloads.length, count + 1);
    assert.deepEqual(await read('wardrobe/catalog.json'), before);
  });
  await test('upload a single complete look with no AI call, duplicate, item or private caption', async () => {
    const count = plans.length,
      generated = edits.length,
      delivered = photos().length;
    const initial = await read('archive/index.json'),
      wardrobe = await read('wardrobe/catalog.json');
    await update('פרטי', {
      documentId: 'document',
      documentMime: 'image/jpeg',
      sourceMessage: '71',
    });
    const add = (await openMenu()).find(
      (x) => x.text === 'הוספת לוק',
    ).callback_data;
    const pending = await read('internal/telegram-uploads.json');
    await cb(add, { actor: '123' });
    assert.deepEqual(await read('archive/index.json'), initial);
    await Promise.all([cb(add), cb(add)]);
    const archive = await read('archive/index.json'),
      look = archive[0];
    assert.equal(archive.length, initial.length + 1);
    assert.deepEqual(archive.slice(1), initial);
    assert.deepEqual(look.outfits, [1]);
    assert.equal(look.date, iso);
    assert.deepEqual(look.labels, ['הלוק שלי']);
    assert.deepEqual(
      await (await fetch(new URL('today.json', base))).json(),
      look,
    );
    const image = await fetch(
      new URL('archive/' + look.batch + '/outfit-1.jpg', base),
    );
    assert.equal(image.status, 200);
    const bytes = Buffer.from(await image.arrayBuffer());
    assert.deepEqual(
      await sharp(bytes).raw().toBuffer(),
      await sharp(garmentBytes).raw().toBuffer(),
    );
    assert.ok(!bytes.includes(Buffer.from('private camera')));
    assert.equal((await sharp(bytes).metadata()).orientation, 6);
    assert.deepEqual(await read('wardrobe/catalog.json'), wardrobe);
    assert.equal(photos().length, delivered + 1);
    assert.equal(
      photos().at(-1).markup.inline_keyboard[0][5].callback_data,
      's:' + look.batch + ':1',
    );
    await put('internal/telegram-uploads.json', pending);
    await cb(add);
    assert.deepEqual(await read('archive/index.json'), archive);
    assert.equal(photos().length, delivered + 1);
    assert.equal(plans.length, count);
    assert.equal(edits.length, generated);
  });
  await test('an upload confirmed after midnight keeps its original Israel date', async () => {
    const date = new Date(Date.parse(iso + 'T12:00:00Z') - 86400000)
      .toISOString()
      .slice(0, 10);
    await update('', { photoId: 'late', sourceMessage: '72' });
    const add = (await openMenu()).find(
      (x) => x.text === 'הוספת לוק',
    ).callback_data;
    const ledger = 'internal/telegram-uploads.json';
    const pending = await read(ledger);
    pending[add.split(':')[1]].date = date;
    await put(ledger, pending);
    await cb(add);
    assert.equal(
      (await read('archive/index.json')).filter((x) => x.date === date).length,
      1,
    );
    assert.equal(
      (await (await fetch(new URL('today.json', base))).json()).date,
      iso,
    );
  });
  await test('buy: authenticated, single catalog commit across site and bot, original only, no extra fitting', async () => {
    const [row]=await publicRows(reviewIndex);
    const key='wardrobe/catalog.json';
    const before=await read(key);
    const plansBefore=plans.length,editsBefore=edits.length;
    const original=Buffer.from(await (await bucket.get(row.original)).arrayBuffer());
    const button='buy:'+row.id;
    const endpoint='api/purchases/'+row.id+'/buy';
    await update('בגדים שאהבתי');
    const gallery=sent.at(-1).reply_markup.inline_keyboard[0][0];
    const ticket=new URLSearchParams(new URL(gallery.url).hash.slice(1)).get('reviews');
    const old=await signTicket('hearts.'+(Date.now()+20000),publisher);
    const expired=await signTicket('reviews.'+(Date.now()-1),publisher);
    const start=cutouts.length;
    for (const token of [bridge,old,expired,'bad',publisher,admin,(await grant()).token])
      await post(endpoint,'{}',token,401);
    await post(endpoint,'{"category":"coats"}',ticket,400);
    await post(endpoint,'{"image":"spoof"}',ticket,400);
    await post('api/items','{}',ticket,401);
    await cb(button,{actor:'123'});
    assert.equal(cutouts.length,start);
    assert.equal((await publicRows('health')).backgroundRemovalConfigured,true);
    failCutout=true;
    try {
      await post(endpoint,'{}',ticket,502);
      await cb(button);
      assert.match(sent.at(-1).text,/ניקוי הרקע נכשל/);
    } finally { failCutout=false; }
    assert.deepEqual(await read(key),before);
    assert.ok(!(await publicRows(reviewIndex))[0].itemId);
    const [result]=await Promise.all([post(endpoint,'{}',ticket),cb(button),cb(button)]);
    const updated=await read(key);
    assert.equal(updated.items.length,before.items.length+1);
    const item=updated.items.at(-1);
    assert.equal(item.category,'sweaters');
    assert.equal(item.description,row.garment);
    assert.equal(item.available,true);
    assert.equal(item.id,result.itemId);
    assert.ok(Date.parse(result.purchasedAt));
    const [saved]=await publicRows(reviewIndex);
    assert.equal(saved.itemId,result.itemId);
    assert.equal(saved.liked,row.liked);
    assert.equal(saved.verdict,row.verdict);
    assert.ok(cutouts.slice(start).every(bytes=>bytes.equals(original)));
    assert.notDeepEqual(Buffer.from(await (await bucket.get(item.image)).arrayBuffer()),original);
    assert.equal((await bucket.list({prefix:'wardrobe/sweaters/'})).objects.length,3);
    const count=cutouts.length;
    await cb('heart:'+row.id+':1');
    assert.equal(sent.at(-1).reply_markup.inline_keyboard[0][1].text,'✓ קניתי');
    await cb(button);
    assert.deepEqual(await post(endpoint,'{}',ticket),result);
    assert.equal(cutouts.length,count);
    assert.deepEqual(await read(key),updated);
    assert.equal(edits.length,editsBefore);
    assert.equal(plans.length,plansBefore);
    await cb('yes:'+item.id);
    assert.equal(await bucket.head(item.image),null);
    await cb(button);
    assert.equal((await read(key)).items.length,before.items.length);
    assert.equal((await publicRows(reviewIndex))[0].itemId,item.id);
  });
  await test('legacy review: unknown category requires a choice, shorts route, eviction preserves the closet',async()=>{
    const row=(await publicRows(reviewIndex))[1];
    row.garment='דגם כחול';
    const id=row.id,key='wardrobe/catalog.json';
    await put(reviewIndex,[row]);
    await bucket.put(row.original,garmentBytes);
    await cb('buy:'+id);
    const choice=sent.at(-1).reply_markup.inline_keyboard.flat().find(x=>x.text==='מכנסיים קצרים');
    assert.equal(choice.callback_data,'buy:'+id+':shorts');
    await cb(choice.callback_data);
    const item=(await read(key)).items.at(-1);
    assert.equal(item.category,'pants');
    assert.equal(item.shorts,true);
    await put(reviewIndex,[]);
    await bucket.delete(row.original);
    assert.ok(await bucket.head(item.image));
    const before=await read(key);
    await cb('buy:'+id);
    assert.match(sent.at(-1).text,/לא זמין/);
    assert.deepEqual(await read(key),before);
  });
  await test('buy without heart: a result outside the 30 favorites can be bought once without changing the gallery', async () => {
    const favorites = Array.from({length:30}, (_, i) => {
      const id = String(i + 100).padStart(24,'0');
      return {id, liked:true, original:'purchases/'+id+'/original.jpg'};
    });
    await put(reviewIndex, favorites);
    await update('🛍️ כדאי לקנות?');
    await update('', { photoId:'buyonly', sourceMessage:String(serial) });
    const [save, check] = sent.at(-1).reply_markup.inline_keyboard[0];
    await cb(check.callback_data);
    await cb(save.callback_data);
    const [[heart, buy]] = photos().at(-1).markup.inline_keyboard;
    assert.equal(buy.callback_data, 'buy:' + check.callback_data.split(':')[1]);
    const n = edits.length;
    const before = await read('wardrobe/catalog.json');
    await cb(buy.callback_data);
    await cb(buy.callback_data);
    assert.equal((await read('wardrobe/catalog.json')).items.length, before.items.length + 1);
    assert.equal(edits.length, n);
    assert.deepEqual(await publicRows(reviewIndex), favorites);
    await cb(heart.callback_data);
    const rows = await publicRows(reviewIndex);
    assert.equal(rows.length, 30);
    assert.equal(rows[0].id, buy.callback_data.slice(4));
    assert.ok(rows[0].itemId);
    assert.equal(rows.at(-1).id, favorites[28].id);
  });
  await test('photo only favorite: category selection and closet copy survive FIFO eviction', async () => {
    const save = async () => {
      await update('כדאי לקנות?');
      await update('', {photoId:'saveonly',sourceMessage:String(serial)});
      await cb(sent.at(-1).reply_markup.inline_keyboard[0][0].callback_data);
    };
    const n = plans.length;
    await save();
    const rows = await publicRows(reviewIndex);
    const [saved] = rows;
    assert.equal(rows.length, 30);
    assert.equal(saved.tryon, undefined);
    await cb('buy:' + saved.id);
    const category = sent.at(-1).reply_markup.inline_keyboard.flat().find(x => x.text === 'מעיל');
    await cb(category.callback_data);
    const item = (await read('wardrobe/catalog.json')).items.at(-1);
    assert.equal(item.description, 'מעיל');
    await put(reviewIndex,[...rows.slice(1),saved]);
    await save();
    assert.equal((await publicRows(reviewIndex)).length,30);
    assert.equal(await bucket.head(saved.original),null);
    assert.ok(await bucket.head(item.image));
    assert.equal(plans.length,n);
  });
  await test('buy: extract worn product once from the original, never from the fitting',async()=>{
    const key='wardrobe/catalog.json', before=await read(key), cuts=cutouts.length;
    try {
      reviewMode='blazer';
      await cb(await purchaseChoice());
      const [[,buy]]=photos().at(-1).markup.inline_keyboard;
      const id=buy.callback_data.split(':')[1], n=edits.length;
      const row=(await read(reviewIndex)).pending.find(x=>x.id===id);
      assert.equal(row.wornByPerson,true);
      const original=Buffer.from(await (await bucket.get(row.original)).arrayBuffer());
      await cb(buy.callback_data,{actor:'123'});
      assert.equal(edits.length,n);
      await Promise.all([cb(buy.callback_data),cb(buy.callback_data)]);
      await cb(buy.callback_data);
      assert.equal(edits.length,n+1);
      assert.equal(edits.at(-1).images.length,1);
      assert.equal(edits.at(-1).images[0].image_url,'data:image/jpeg;base64,'+original.toString('base64'));
      assert.equal(cutouts.length,cuts);
      const catalog=await read(key), item=catalog.items.at(-1);
      assert.equal(catalog.items.length,before.items.length+1);
      assert.equal(catalog.purchaseReceipts[id].isolated,true);
      assert.equal(item.category,'coats');
      assert.deepEqual(Buffer.from(await (await bucket.get(item.image)).arrayBuffer()),jpg(n+1));
      assert.deepEqual(Buffer.from(await (await bucket.get(row.original)).arrayBuffer()),original);
    } finally { reviewMode='skip'; }
  });
  await test('buy: online gallery purchase cannot publish the person when extraction fails',async()=>{
    const key='wardrobe/catalog.json', before=await read(key);
    try {
      reviewMode='blazer';
      await cb(await purchaseChoice());
      const [[heart,buy]]=photos().at(-1).markup.inline_keyboard;
      await cb(heart.callback_data);
      const id=buy.callback_data.split(':')[1];
      const ticket=await signTicket('reviews.'+(Date.now()+30000),publisher);
      const endpoint='api/purchases/'+id+'/buy';
      reviewMode='extractionFail';
      await post(endpoint,'{}',ticket,424);
      assert.deepEqual(await read(key),before);
      reviewMode='skip';
      const n=edits.length;
      const saved=await post(endpoint,'{}',ticket);
      await cb(buy.callback_data);
      assert.equal(edits.length,n+1);
      assert.equal((await read(key)).items.at(-1).id,saved.itemId);
    } finally { reviewMode='skip'; }
  });
  await test('repair: explicit person confirmation replaces only the closet photo once',async()=>{
    const key='wardrobe/catalog.json';
    const id='bc'.repeat(12), original='purchases/'+id+'/original.jpg';
    await put(reviewIndex,[{id,original,category:'coats',garment:'בלייזר שמנת',liked:true}]);
    await bucket.put(original,garmentBytes);
    await cb('buy:'+id);
    const before=await read(key), item=before.items.at(-1), n=edits.length;
    await cb('bought:'+id);
    const action=sent.at(-1).reply_markup.inline_keyboard[0][0];
    assert.match(action.text,/בתשלום/);
    await cb(action.callback_data,{actor:'123'});
    assert.equal(edits.length,n);
    await Promise.all([cb(action.callback_data),cb(action.callback_data)]);
    await cb(action.callback_data);
    const after=await read(key), next=after.items.at(-1);
    assert.equal(edits.length,n+1);
    assert.equal(after.items.length,before.items.length);
    assert.notEqual(next.image,item.image);
    assert.deepEqual({...next,image:item.image},item);
    assert.equal(after.purchaseReceipts[id].itemId,item.id);
    assert.equal(after.purchaseReceipts[id].purchasedAt,before.purchaseReceipts[id].purchasedAt);
    assert.equal(await bucket.head(item.image),null);
    assert.equal((await fetch(new URL(next.image,base))).status,200);
    assert.deepEqual(Buffer.from(await (await bucket.get(original)).arrayBuffer()),garmentBytes);
    assert.equal((await publicRows(reviewIndex))[0].original,original);
  });
  await test('Telegram upload: failed foreground service keeps original private and allows retry',async()=>{
    const key='wardrobe/catalog.json';
    const before=await read(key);
    await update('',{photoId:'retry',sourceMessage:'73'});
    const button=(await openMenu())[0].callback_data;
    failCutout=true;
    try { await cb(button); } finally { failCutout=false; }
    assert.deepEqual(await read(key),before);
    assert.match(sent.at(-1).text,/ניקוי הרקע נכשל/);
    await cb(button);
    assert.equal((await read(key)).items.length,before.items.length+1);
  });
  await test('two looks: numbering failure before send falls back to separate photos with matching controls',async()=>{
    const ticket=await grant(),two=form(ticket.batch);
    const images=two.getAll('image').slice(0,2);
    two.delete('image');two.delete('label');
    images.forEach((image,i)=>{two.append('image',image);two.append('label','לוק '+(i+1))});
    const count=albums().length;
    failAlbum=true;
    try { await post('api/looks',two,ticket.token,201); }finally{failAlbum=false}
    assert.equal(albums().length,count);
    for(const [i,photo] of photos().slice(-2).entries()){
      assert.equal(photo.caption,(i+1)+'. לוק '+(i+1));
      assert.equal(photo.markup.inline_keyboard[0].at(-1).callback_data,'s:'+ticket.batch+':'+(i+1));
    }
  });
  await test('old alternatives removed, chosen kept 18 months, ratings and preferences intact', async () => {
    const oldDate = (months) => {
      const d = new Date(iso);
      d.setUTCDate(1);
      d.setUTCMonth(d.getUTCMonth() - months);
      return d.toISOString().slice(0, 10);
    };
    const rows = [4, 19].map((m) => ({
      date: oldDate(m),
      batch: oldDate(m) + '-01',
      outfits: [1, 2, 3],
      format: 'jpg',
      labels: ['one', 'two', 'three'],
    }));
    const key = (r, n) => 'archive/' + r.batch + '/outfit-' + n + '.jpg';
    for (const row of rows)
      for (const n of row.outfits) await bucket.put(key(row, n), jpg(n));
    await put('archive/index.json', rows);
    await put(
      'selections.json',
      rows.map(({ batch, date }) => ({ date, batch, outfit: 2 })),
    );
    const ratings = await read('ratings.json');
    await put('preferences.json', { color: 'blue' });
    const ticket = await grant();
    await post('api/looks', form(ticket.batch), ticket.token, 201);
    const index = await read('archive/index.json');
    assert.equal(index.length, 2);
    assert.deepEqual(index[1].outfits, [2]);
    assert.deepEqual(index[1].labels, ['two']);
    assert.ok(await bucket.head(key(rows[0], 2)));
    assert.equal(await bucket.head(key(rows[0], 1)), null);
    assert.equal(await bucket.head(key(rows[1], 2)), null);
    assert.equal((await read('selections.json')).length, 1);
    assert.deepEqual(await read('ratings.json'), ratings);
    assert.deepEqual(await read('preferences.json'), { color: 'blue' });
  });
  const styleKey = 'internal/personal-style.json',
    paidKey = 'internal/telegram-paid.json';
  const styleStart = async (photoId = 'portrait') => {
    await cb('style:new');
    assert.match(sent.at(-1).text, /צילום פנים/);
    await update('do not include this caption', {
      photoId,
      sourceMessage: String(serial),
    });
    const [[confirm, cancel]] = sent.at(-1).reply_markup.inline_keyboard;
    assert.match(confirm.text, /בתשלום/);
    return [confirm.callback_data, cancel.callback_data];
  };
  const privateGet = (path, token) =>
    fetch(new URL(path, base), {
      headers: token ? { Authorization: 'Bearer ' + token } : {},
    });
  const checkStyleLink = () => {
    const report = sent.findLast((x) =>
      x.text?.startsWith('אבחון הצבעים והסטייל שלי'),
    );
    const url = new URL(report.reply_markup.inline_keyboard[0][0].url);
    assert.equal(url.pathname, '/WARDROBELY/');
    assert.equal(url.search, '?view=style');
    assert.equal(url.hash,'');
  };
  await test('style: owner consent, expiry and mode isolation before download', async () => {
    const start = [downloads.length, plans.length, edits.length];
    await update('👕 הארון שלי');
    const action = sent
      .at(-1)
      .reply_markup.inline_keyboard.flat()
      .find((x) => x.text === 'אבחון צבעים וסטייל');
    await cb(action.callback_data);
    assert.match(sent.at(-1).text, /צילום פנים/);
    await update('', { photoId: 'face', sourceMessage: String(serial) });
    const [confirm, cancel] = sent
      .at(-1)
      .reply_markup.inline_keyboard.flat()
      .map((x) => x.callback_data);
    await cb(confirm, { actor: '67890' });
    await cb('add:' + confirm.split(':')[1] + ':back');
    await cb(cancel);
    assert.match(sent.at(-1).text, /האבחון בוטל/);
    await cb(confirm);
    const [stale] = await styleStart();
    const ledger = await read('internal/telegram-uploads.json');
    ledger[stale.split(':')[1]].expires = 1;
    await put('internal/telegram-uploads.json', ledger);
    await cb(stale);
    assert.deepEqual([downloads.length, plans.length, edits.length], start);
    assert.equal(await bucket.head(styleKey), null);
    assert.equal((await privateGet('api/style')).status,404);
    await cb((await styleStart('malformed'))[0]);
    assert.match(sent.at(-1).text, /לא הופעל אבחון/);
    assert.deepEqual([plans.length, edits.length], start.slice(1));
  });
  await test('style: portrait-only input, five colors in order plus white, public report and comparison without a token', async () => {
    await put(paidKey, {});
    const catalog = await read('wardrobe/catalog.json'),
      history = await read('archive/index.json');
    const [confirm] = await styleStart();
    const p = plans.length,
      e = edits.length;
    await Promise.all([cb(confirm), cb(confirm)]);
    await cb(confirm);
    assert.equal(plans.length, p + 1);
    assert.equal(edits.length, e + 1);
    const plan = plans.at(-1),
      edit = edits.at(-1);
    assert.equal(plan.text.format.name, 'personal_style');
    assert.equal(plan.text.format.strict, true);
    assert.equal(plan.store, false);
    assert.equal(plan.input.length, 1);
    assert.equal(plan.input[0].content.length, 1);
    const [image] = plan.input[0].content;
    assert.equal(image.detail, 'high');
    assert.equal(image.type, 'input_image');
    assert.match(image.image_url, /^data:image\/jpeg;base64,/);
    assert.equal(
      Buffer.from(image.image_url.split(',')[1], 'base64').includes(
        'private camera',
      ),
      false,
    );
    assert.ok(!JSON.stringify(plan).includes('do not include'));
    assert.ok(!plan.instructions.includes('#101011'));
    assert.equal(edit.store, false);
    assert.deepEqual(edit.images, [{ image_url: image.image_url }]);
    assert.equal(edit.n, 1);
    assert.equal(edit.size, '2304x768');
    assert.ok(
      edit.prompt.includes(
        '#101011, #121213, #141415, #161617, #1818FF, #FFFFFF',
      ),
    );
    assert.equal(Object.keys(await read(paidKey)).length, 2);
    const row = await read(styleKey);
    checkStyleLink();
    assert.ok(row.hasPhoto);
    assert.equal(row.colors.length, 5);
    assert.ok(!JSON.stringify(row).includes('base64'));
    assert.ok(
      !JSON.stringify(await read('internal/telegram-uploads.json')).includes(
        '"portrait"',
      ),
    );
    assert.deepEqual(photos().at(-1).bytes, panorama);
    assert.deepEqual(await read('wardrobe/catalog.json'), catalog);
    assert.deepEqual(await read('archive/index.json'), history);
    assert.deepEqual(await publicRows('preferences.json'), { color: 'blue' });
    const photo = 'internal/style/' + row.id + '.jpg';
    for (const key of [styleKey, photo])
      assert.equal((await privateGet(key)).status, 404);
    const response = await privateGet('api/style');
    assert.equal(response.status,200);
    assert.equal(response.headers.get('cache-control'),'no-store');
    const result=await response.json();
    assert.deepEqual(Object.keys(result).sort(),['colors','hasPhoto','styles','summary','version']);
    assert.deepEqual(result.styles,sampleStyle.styles);
    assert.deepEqual(result.colors,row.colors);
    const picture=await privateGet('api/style/photo?version='+encodeURIComponent(result.version));
    assert.equal(picture.status,200);
    assert.equal(picture.headers.get('cache-control'),'no-store');
    assert.deepEqual(Buffer.from(await picture.arrayBuffer()),panorama);
    assert.equal((await privateGet('api/style/photo?version=stale')).status,404);
    await cb('closet:style');
    assert.equal(plans.length, p + 1);
    assert.equal(edits.length, e + 1);
    assert.equal(photos().at(-1).method, 'sendPhoto');
  });
  await test('style: recommendations get only palette and style names. Reassessment stays isolated', async () => {
    const check = (plan) => {
      const context = JSON.stringify(plan.input);
      assert.ok(context.includes('personalStyle'));
      assert.ok(context.includes('#1818FF'));
      assert.ok(context.includes('סגנון דוגמה'));
      assert.ok(!context.includes('פרטי'));
    };
    await put('wardrobe/catalog.json', { items });
    await update('לוק: ערב');
    check(plans.at(-1));
    await cb(await purchaseChoice());
    check(plans.at(-1));
    const previous = await read(styleKey),
      num = edits.length;
    analysis = {
      usable: false,
      summary: 'נדרשת תמונה ברורה יותר',
      colors: [],
      styles: [],
    };
    await cb((await styleStart())[0]);
    assert.match(sent.at(-1).text, /ברורה יותר/);
    assert.equal(plans.at(-1).input[0].content.length, 1);
    assert.ok(!JSON.stringify(plans.at(-1)).includes('דוגמה'));
    for (const [hex, expected] of [['#FFFFFF', /לבן/], ['#101011', /כפול/], ['red', /קוד הצבע/]]) {
      analysis = structuredClone(sampleStyle);
      analysis.colors[1].hex = hex;
      await cb((await styleStart())[0]);
      assert.match(sent.at(-1).text, expected);
    }
    assert.equal(edits.length, num);
    assert.deepEqual(await read(styleKey), previous);
    analysis = sampleStyle;
  });
  await test('style: valid Hebrew with punctuation, wrapping, RTL marks and longer explanations is saved and reopened without new calls', async () => {
    const input = structuredClone(sampleStyle);
    input.summary = '  גוון\u200f  חום/דבש\n  ליד הפנים  ';
    input.colors[1].name = 'כחול/ירוק';
    input.colors[1].reason = 'מתאים '.repeat(37).trim();
    input.colors[1].hex = '  #121213 ';
    analysis = input;
    const p = plans.length,
      e = edits.length;
    await cb((await styleStart())[0]);
    const saved = await read(styleKey);
    assert.equal(saved.summary, 'גוון חום/דבש ליד הפנים');
    assert.equal(saved.colors[1].reason, input.colors[1].reason);
    assert.equal(saved.colors[1].name, 'כחול/ירוק');
    assert.equal(saved.colors[1].hex, '#121213');
    const ledger = await read(paidKey);
    await update('/start wardrobely_style');
    const restored = await privateGet('api/style');
    assert.equal((await restored.json()).summary, saved.summary);
    assert.equal(plans.length, p + 1);
    assert.equal(edits.length, e + 1);
    assert.deepEqual(await read(paidKey), ledger);
    analysis = sampleStyle;
  });
  await test('style: stage-specific errors with no raw provider text, no retries and no loss of the last successful report', async () => {
    const previous = await read(styleKey),
      e = edits.length;
    const privateText = 'PRIVATE_TEST_MARKER';
    const cases = [
      [
        () =>
          Response.json(
            { error: { message: privateText, code: 'invalid_json_schema' } },
            { status: 400 },
          ),
        /מבנה התשובה.*400/,
      ],
      [
        () =>
          Response.json(
            { error: { message: privateText, code: 'insufficient_quota' } },
            { status: 429 },
          ),
        /מכסת החשבון.*429/,
      ],
      [
        () =>
          Response.json(
            { error: { message: privateText, code: privateText } },
            { status: 401 },
          ),
        /הזדהות.*401/,
      ],
      [() => new Response(privateText, { status: 503 }), /תקלה בשירות.*503/],
      [() => new Response(privateText), /ניתנת לקריאה/],
      [() => Response.json({ status: 'incomplete' }), /חלקית/],
      [() => Response.json({ output: [] }), /לא החזיר טקסט/],
      [
        () =>
          Response.json({
            output: [
              {
                type: 'message',
                content: [{ type: 'refusal', refusal: privateText }],
              },
            ],
          }),
        /סירב/,
      ],
      [
        () =>
          Response.json({
            output: [
              {
                type: 'message',
                content: [{ type: 'output_text', text: privateText }],
              },
            ],
          }),
        /מבנה הנתונים/,
      ],
    ];
    for (const [failure, reason] of cases) {
      const p = plans.length;
      styleResponse = failure;
      const [confirm] = await styleStart();
      await cb(confirm);
      const text = sent.at(-1).text;
      assert.match(text, reason);
      assert.match(text, /לא הופעלה הדמיה/);
      assert.ok(!text.includes(privateText));
      await cb(confirm);
      assert.equal(plans.length, p + 1);
    }
    styleResponse = null;
    for (const [reason, expected] of [
      ['לחץ https://example.com/' + privateText, /קישור/],
      ['כתובת www.example.com', /קישור/],
      ['טקסט <script>', /תו אסור/],
      ['צבע '.repeat(90), /מגבלה/],
      [privateText, /בעברית/],
    ]) {
      analysis = structuredClone(sampleStyle);
      analysis.colors[3].reason = reason;
      await cb((await styleStart())[0]);
      assert.match(sent.at(-1).text, expected);
      assert.match(sent.at(-1).text, /גוון 4/);
      assert.ok(!sent.at(-1).text.includes(privateText));
    }
    analysis = sampleStyle;
    assert.deepEqual(await read(styleKey), previous);
    assert.equal(edits.length, e);
  });
  await test('style: invalid panorama keeps text, removes old photo and revokes previous view', async () => {
    const before = await read(styleKey);
    comparison = jpg(1);
    await cb((await styleStart())[0]);
    assert.match(sent.at(-1).text, /ההדמיה לא התקבלה/);
    assert.equal((await read(styleKey)).hasPhoto, false);
    assert.equal(await bucket.head('internal/style/' + before.id + '.jpg'), null);
    assert.equal((await privateGet('api/style')).status, 200);
    assert.equal((await privateGet('api/style/photo')).status, 404);
    comparison = panorama;
  });
  await test('style: shared limit, text on last slot and no overrun', async () => {
    await put(
      paidKey,
      Object.fromEntries(
        Array.from({ length: 99 }, (_, i) => [i, iso.slice(0, 7)]),
      ),
    );
    const p = plans.length,
      e = edits.length;
    await cb((await styleStart())[0]);
    assert.match(sent.at(-1).text, /לא נותרה מכסה/);
    await cb((await styleStart())[0]);
    assert.match(sent.at(-1).text, /100/);
    assert.equal(plans.length, p + 1);
    assert.equal(edits.length, e);
    assert.equal(Object.keys(await read(paidKey)).length, 100);
  });
} finally {
  await worker.dispose();
}
