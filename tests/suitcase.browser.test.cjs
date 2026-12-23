const { test } = require('node:test');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const http = require('node:http');
const fs = require('node:fs/promises');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aR/oAAAAASUVORK5CYII=',
  'base64',
);
const date = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Asia/Jerusalem',
}).format(new Date());
const addDays = (d, n) =>
  new Date(Date.parse(d + 'T00:00:00Z') + n * 86400000)
    .toISOString()
    .slice(0, 10);
const catalog = {
  items: [
    {
      id: 'shirt-1',
      category: 'shirts',
      description: 'navy shirt',
      available: true,
      image: 'wardrobe/shirts/shirt-1.jpg',
    },
    {
      id: 'shirt-2',
      category: 'shirts',
      description: 'unavailable',
      available: false,
      image: 'wardrobe/shirts/shirt-2.jpg',
    },
    {
      id: 'pants-1',
      category: 'pants',
      description: 'long jeans',
      available: true,
      image: 'wardrobe/pants/pants-1.jpg',
    },
    {
      id: 'coat-1',
      category: 'coats',
      description: 'blue fur lined',
      available: true,
      image: 'wardrobe/coats/coat-1.jpg',
    },
    {
      id: 'shoe-1',
      category: 'shoes',
      description: 'hiking boots',
      available: true,
      image: 'wardrobe/shoes/shoe-1.jpg',
    },
  ],
};
const cities = {
  FR: [
    {
      id: 1,
      name: 'פריז',
      country_code: 'FR',
      country: 'צרפת',
      admin1: 'איל-דה-פראנס',
      latitude: 48.85,
      longitude: 2.35,
    },
    {
      id: 7,
      name: 'פריז',
      country_code: 'FR',
      country: 'צרפת',
      admin1: 'אזור אחר',
      latitude: 45.1,
      longitude: 3.1,
    },
  ],
  IT: [
    {
      id: 2,
      name: 'רומא',
      country_code: 'IT',
      country: 'איטליה',
      latitude: 41.9,
      longitude: 12.5,
    },
  ],
};
function weather() {
  const time = Array.from({ length: 16 }, (_, i) => addDays(date, i));
  return {
    daily: {
      time,
      ...Object.fromEntries(
        Object.entries({
          temperature_2m_min: 4,
          temperature_2m_max: 12,
          apparent_temperature_min: 2,
          apparent_temperature_max: 11,
          precipitation_sum: 2,
          wind_speed_10m_max: 35,
          snowfall_sum: 0,
        }).map(([k, v]) => [k, time.map(() => v)]),
      ),
    },
  };
}
test('SPA suitcase, selected cities, multiple stops, responsive view, error/retry', async () => {
  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://localhost');
      const file = path.resolve(
        root,
        '.' + (url.pathname === '/' ? '/index.html' : url.pathname),
      );
      if (!file.startsWith(root + path.sep)) {
        res.writeHead(403).end();
        return;
      }
      const data = await fs.readFile(file);
      const types = {
        '.html': 'text/html',
        '.css': 'text/css',
        '.js': 'text/javascript',
        '.mjs': 'text/javascript',
      };
      res
        .writeHead(200, {
          'Content-Type':
            types[path.extname(file)] || 'application/octet-stream',
        })
        .end(data);
    } catch {
      res.writeHead(404).end();
    }
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  let browser;
  try {
    browser = await chromium.launch({
      headless: true,
      args: ['--no-sandbox'],
      ...(process.env.CHROMIUM_PATH
        ? { executablePath: process.env.CHROMIUM_PATH }
        : {}),
    });
    const page = await browser.newPage({
      viewport: { width: 1366, height: 900 },
    });
    page.setDefaultTimeout(4000);
    let failWeather = false,
      failGeo = false;
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.route(
      'https://wardrobely-worker.hagayo.workers.dev/**',
      async (route) => {
        const url = new URL(route.request().url());
        if (url.pathname.endsWith('.jpg'))
          return route.fulfill({ contentType: 'image/png', body: png });
        await route.fulfill({
          json: url.pathname.includes('catalog.json') ? catalog : [],
          headers: { 'access-control-allow-origin': '*' },
        });
      },
    );
    await page.route(
      'https://geocoding-api.open-meteo.com/**',
      async (route) => {
        const u = new URL(route.request().url());
        if (failGeo) return route.fulfill({ status: 503 });
        await route.fulfill({
          json: {
            results:
              u.searchParams.get('name') === 'unknown'
                ? []
                : cities[u.searchParams.get('countryCode')] || [],
          },
          headers: { 'access-control-allow-origin': '*' },
        });
      },
    );
    await page.route('https://api.open-meteo.com/**', async (route) => {
      if (failWeather)
        return route.fulfill({
          status: 503,
          headers: { 'access-control-allow-origin': '*' },
        });
      await route.fulfill({
        json: weather(),
        headers: { 'access-control-allow-origin': '*' },
      });
    });
    await page.route('https://archive-api.open-meteo.com/**', (r) =>
      r.fulfill({
        status: 503,
        headers: { 'access-control-allow-origin': '*' },
      }),
    );
    await page.goto(
      'http://127.0.0.1:' + server.address().port + '/?view=suitcase',
    );
    await page.locator('#suitcase').waitFor({ state: 'visible' });
    assert.equal(
      (await page.locator('nav [aria-current]').textContent()).trim(),
      'מזוודה',
    );
    assert.equal(await page.locator('.trip-stop').count(), 1);
    const first = page.locator('.trip-stop').first();
    await first.locator('.trip-country select').selectOption('FR');
    await first.locator('input[type=search]').fill('unknown');
    await page.locator('#tripGenerate').click();
    await first.getByText('לא נמצאה עיר', { exact: false }).waitFor();
    failGeo = true;
    await first.locator('input[type=search]').fill('Paris');
    await page.locator('#tripGenerate').click();
    await first.getByText('חיפוש העיר נכשל', { exact: false }).waitFor();
    failGeo = false;
    await page.locator('#tripGenerate').click();
    await first
      .locator('select[aria-label="בחר עיר מתוצאות החיפוש"]')
      .waitFor();
    await page.locator('#tripGenerate').click();
    assert.ok(
      await first
        .locator('.trip-city select')
        .evaluate((el) => el === document.activeElement),
    );
    await first
      .locator('select[aria-label="בחר עיר מתוצאות החיפוש"]')
      .selectOption('1');
    await first.locator('input[type=number]').fill('3');
    await page.locator('#tripAdd').click();
    const second = page.locator('.trip-stop').nth(1);
    await second.locator('.trip-country select').selectOption('IT');
    await second.locator('input[type=search]').fill('Rome');

    await second.locator('input[type=number]').fill('2');
    assert.match(await page.locator('#tripTotal').textContent(), /5 ימים/);
    await page.locator('#tripGenerate').click();
    await page.locator('#tripResult').waitFor({ state: 'visible' });
    assert.equal(await page.locator('.trip-weather-row').count(), 2);
    assert.ok(
      (await page.locator('#tripResult').textContent()).includes('חוסרים'),
    );
    assert.equal(
      await page
        .locator('.trip-item')
        .filter({ hasText: 'unavailable' })
        .count(),
      0,
    );
    const img = page.locator('.trip-item img').first();
    await img.click();
    await page.locator('main dialog[open]').waitFor();
    await page.locator('main dialog').click();
    for (const width of [1366, 768, 393, 320]) {
      await page.setViewportSize({ width, height: 900 });
      assert.ok(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
        'overflow at ' + width,
      );
      assert.ok(await page.locator('#tripGenerate').isVisible());
    }
    if (process.env.SUITCASE_SCREENSHOT)
      await page.screenshot({
        path: process.env.SUITCASE_SCREENSHOT,
        fullPage: true,
      });
    await page.locator('nav [data-page=items]').click();
    await page.locator('#items').waitFor({ state: 'visible' });
    await page.locator('nav [data-page=suitcase]').click();
    assert.ok(await page.locator('#tripResult').isVisible());
    await second.locator('input[type=number]').fill('3');
    assert.equal(await page.locator('#tripResult').isVisible(), false);
    failWeather = true;
    await page.locator('#tripGenerate').click();
    await page.locator('#tripStatus.trip-error').waitFor();
    assert.equal(await page.locator('#tripResult').isVisible(), false);
    failWeather = false;
    await page.locator('#tripGenerate').click();
    await page.locator('#tripResult').waitFor();
    await second.getByRole('button', { name: 'הסרת יעד' }).click();
    assert.equal(await page.locator('.trip-stop').count(), 1);
    assert.ok(await first.locator('.trip-remove').isHidden());
    // Regression: just enter the two Hebrew names and submit once.
    cities.GB = [
      {
        id: 3,
        name: 'לונדון',
        country_code: 'GB',
        country: 'בריטניה',
        latitude: 51.5,
        longitude: -0.1,
      },
    ];
    await first.locator('.trip-country select').selectOption('IT');
    await first.locator('input[type=search]').fill('רומא');
    await first.locator('input[type=number]').fill('4');
    await page.locator('#tripAdd').click();
    await second.locator('.trip-country select').selectOption('GB');
    await second.locator('input[type=search]').fill('לונדון');
    await page.locator('#tripGenerate').click();
    await page.locator('#tripResult').waitFor();
    assert.deepEqual(
      await page.locator('.trip-weather-row strong').allTextContents(),
      ['רומא, איטליה', 'לונדון, בריטניה'],
    );
    assert.match(await page.locator('#tripTotal').textContent(), /5 ימים/);
    assert.deepEqual(errors, []);
  } finally {
    await browser?.close();
    await new Promise((r) => server.close(r));
  }
});
