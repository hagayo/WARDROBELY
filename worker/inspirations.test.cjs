// Run with Playwright and Chromium installed. No calls to production services.
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const path = require('node:path');
const today = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Asia/Jerusalem',
}).format(new Date());
const site = 'https://hagayo.github.io/WARDROBELY/';
const media = 'https://wardrobely-worker.hagayo.workers.dev/';
const library = (kind, ids) =>
  ids.map((inspirationId) => ({
    inspirationId,
    image: 'inspirations/' + kind + '/' + inspirationId + '.jpg',
  }));
const archive = [
  {
    date: today,
    batch: today + '-01',
    outfits: [1],
    format: 'jpg',
    inspirationId: 'a',
  },
  {
    date: today,
    batch: today + '-02',
    outfits: [1],
    format: 'jpg',
    inspirationId: 'b',
  },
  { date: '2025-10-05', batch: '2025-10-05-01', outfits: [1], format: 'jpg' },
  {
    date: today,
    batch: today + '-03',
    outfits: [1],
    format: 'jpg',
    inspirationId: 'd',
  },
];
async function exercise(browser, width) {
  const page = await browser.newPage({
    viewport: { width, height: 850 },
    hasTouch: width < 680,
  });
  page.setDefaultTimeout(3500);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  let documents = 0,
    fail = false,
    empty = false;
  await page.route('**/*', async (route) => {
    const url = route.request().url().split('?')[0];
    if (url.startsWith(site)) {
      if (route.request().isNavigationRequest()) documents++;
      return route.fulfill({
        path: path.join(
          __dirname,
          '..',
          url.slice(site.length) || 'index.html',
        ),
      });
    }
    assert.ok(url.startsWith(media));
    const key = url.slice(media.length);
    const headers = { 'Access-Control-Allow-Origin': '*' };
    if (key.endsWith('.jpg'))
      return route.fulfill({
        headers,
        contentType: 'image/svg+xml',
        body: '<svg xmlns="http://www.w3.org/2000/svg" width="600" height="900"><rect width="100%" height="100%" fill="#d8c3ab"/></svg>',
      });
    if (fail && key.startsWith('inspirations/'))
      return route.fulfill({ headers, status: 503 });
    const data = {
      'wardrobe/catalog.json': {
        items: [
          { category: 'shirts', image: 'wardrobe/shirts/s.jpg', id: 's' },
        ],
      },
      'archive/index.json': archive,
      'selections.json': [],
      'inspirations/originals/index.json': library(
        'originals',
        empty ? [] : ['a', 'b', 'c', 'unmatched'],
      ),
      'inspirations/tryons/index.json': library(
        'tryons',
        empty ? [] : ['c', 'd', 'a'],
      ),
    };
    assert.ok(data[key], key);
    return route.fulfill({ headers, json: data[key] });
  });
  await page.goto(site);
  const nav = page.locator('nav button');
  const labels = ['הלוק היומי', 'לוק לפי תאריך', 'הפריטים שלי', 'השראות', 'מזוודה', 'בגדים שאהבתי', 'המלצות סטייל'];
  assert.deepEqual(
    (await nav.allTextContents()).map((x) => x.trim()),
    labels,
  );
  async function compact(selector) {
    assert.ok(
      await page.locator(selector).evaluateAll((nodes) =>
        nodes.every((el, i) => {
          const r = el.getBoundingClientRect(),
            prev = nodes[i - 1]?.getBoundingClientRect();
          return (
            r.x >= 0 &&
            r.right <= innerWidth + 0.5 &&
            (!prev || r.top >= prev.bottom || (r.top === prev.top && r.right <= prev.left + 0.5))
          );
        }),
      ),
      selector + ' ' + width,
    );
    assert.ok(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    );
  }
  await page.locator('#today img').first().waitFor();
  await compact('nav button');
  await nav.nth(1).click();
  await page.locator('.tools select').selectOption('2025-10-05');
  assert.equal(await page.locator('#archive img').count(), 1);
  assert.match(
    await page.locator('#archive img').getAttribute('src'),
    /2025-10-05/,
  );
  await nav.nth(2).click();
  await page.locator('#items img').waitFor();
  await page.locator('#add').click();
  await page.locator('#upload[open] #cancel').click();
  await nav.nth(3).click();
  await compact('nav button');
  await compact('#modes button');
  const modes = page.locator('#modes button'),
    images = page.locator('#inspirations img');
  await images.nth(3).waitFor();
  assert.equal(await images.count(), 4);
  await modes.nth(1).click();
  await images.nth(2).waitFor();
  assert.equal(await images.count(), 3);
  await modes.nth(2).click();
  const rows = page.locator('.comparison');
  await rows.nth(3).waitFor();
  assert.deepEqual(
    await rows.evaluateAll((els) =>
      els.map((el) =>
        [...el.querySelectorAll('img')].map((img) =>
          img.src.split('/').slice(-2).join('/'),
        ),
      ),
    ),
    [
      ['originals/a.jpg', 'tryons/a.jpg', today + '-01/outfit-1.jpg'],
      ['originals/b.jpg', today + '-02/outfit-1.jpg'],
      ['originals/c.jpg', 'tryons/c.jpg'],
      ['tryons/d.jpg', today + '-03/outfit-1.jpg'],
    ],
  );
  await images.first().click();
  await page.locator('main dialog[open] img').click();
  const row = rows.first();
  const metrics = await row.evaluate((r) => [
    r.clientWidth,
    r.scrollWidth,
    ...[...r.querySelectorAll('img')].map((i) => i.clientHeight),
  ]);
  assert.equal(new Set(metrics.slice(2)).size, 1);
  if (width <= 680) {
    assert.ok(metrics[1] > metrics[0]);
    await row.evaluate((r) => (r.scrollLeft = -r.scrollWidth));
    await page.waitForFunction(
      () => document.querySelector('.comparison').scrollLeft < 0,
    );
  } else assert.equal(metrics[0], metrics[1]);
  await nav.nth(1).click();
  assert.equal(await page.locator('.tools select').inputValue(), '2025-10-05');
  fail = true;
  await nav.nth(3).click();
  const retry = page.getByRole('button', { name: 'ניסיון חוזר' });
  await retry.waitFor();
  fail = false;
  empty = true;
  await retry.click();
  await page.getByText('עדיין אין לוקים להשוואה').waitFor();
  assert.equal(documents, 1);
  await page.goto(site + '?view=search');
  await page.locator('#archive img').first().waitFor();
  await page.goto(site + '?view=inspirations');
  await page.getByText('עדיין אין תמונות השראה').waitFor();
  assert.deepEqual(errors, []);
  await page.close();
  console.log('Passed', width);
}
(async () => {
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH,
  });
  try {
    for (const width of [320, 360, 390, 680, 720, 861, 1440])
      await exercise(browser, width);
  } finally {
    await browser.close();
  }
})().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
