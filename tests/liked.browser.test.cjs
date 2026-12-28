const { test } = require('node:test');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const path = require('node:path');
test('liked: saved only, direct photos, owner heart, detail swap, expiry and responsive SPA', async () => {
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH,
  });
  try {
    const page = await browser.newPage();
    page.setDefaultTimeout(4500);
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    let documents = 0,
      patches = 0,
      expired = false;
    const gallery = Array.from({ length: 32 }, (_, i) => {
      const id = String(i).padStart(24, '0');
      return {
        id,
        original: 'purchases/' + id + '/original.jpg',
        tryon: 'purchases/' + id + '/tryon.jpg',
        liked: i !== 1,
        garment: 'סוודר פסים',
        verdict: i % 2 ? 'כדאי לקנות' : 'הייתי מוותר',
        summary: 'הגוון מתאים לך, אבל יש לך סוודר דומה',
        advice: 'הייתי משלב עם הג׳ינס הכחול ונעלי הספורט.',
      };
    });
    const direct = gallery[2];
    direct.garment = 'פריט שמור';
    for (const key of ['tryon', 'summary', 'advice', 'verdict'])
      delete direct[key];
    const site = 'https://hagayo.github.io/WARDROBELY/';
    let purchases = 0;
    const fake = 'reviews.' + (Date.now() + 600000) + '.test';
    await page.route('**/*', async (r) => {
      const request = r.request(),
        url = new URL(request.url());
      if (url.hostname === 'hagayo.github.io') {
        if (request.isNavigationRequest()) documents++;
        return r.fulfill({
          path: path.join(
            __dirname,
            '..',
            url.pathname.slice('/WARDROBELY/'.length) || 'index.html',
          ),
        });
      }
      const headers = {
        'access-control-allow-origin': '*',
        'access-control-allow-methods': 'PATCH, GET, POST, OPTIONS',
        'access-control-allow-headers': 'Content-Type, Authorization',
      };
      if (request.method() === 'OPTIONS')
        return r.fulfill({ status: 204, headers });
      if (request.method() === 'POST') {
        purchases++;
        assert.equal(request.headers().authorization, 'Bearer ' + fake);
        assert.equal(url.pathname, '/api/purchases/' + gallery[0].id + '/buy');
        assert.deepEqual(request.postDataJSON(), {});
        if (purchases === 1) return r.fulfill({ status: 502, headers });
        gallery[0].itemId = 'sweater-007';
        return r.fulfill({
          json: { id: gallery[0].id, itemId: gallery[0].itemId },
          headers,
        });
      }
      if (url.pathname === '/wardrobe/catalog.json')
        return r.fulfill({
          json: {
            items: gallery[0].itemId
              ? [
                  {
                    id: gallery[0].itemId,
                    image: 'wardrobe/sweaters/sweater-007.jpg',
                    category: 'sweaters',
                  },
                ]
              : [],
          },
          headers,
        });
      if (request.method() === 'PATCH') {
        patches++;
        assert.equal(request.headers().authorization, 'Bearer ' + fake);
        if (expired) return r.fulfill({ status: 401, headers });
        const row = gallery.find(
          (x) => url.pathname === '/api/purchases/' + x.id + '/like',
        );
        row.liked = request.postDataJSON().liked;
        return r.fulfill({ json: { id: row.id, liked: row.liked }, headers });
      }
      if (url.pathname.endsWith('.jpg')) {
        const local = process.env.WARDROBE_FIXTURES;
        return r.fulfill({
          path: local
            ? path.join(
                local,
                url.pathname.endsWith('original.jpg')
                  ? 'wardrobe/sweaters/sweater-004.jpg'
                  : 'outfit-3.jpg',
              )
            : path.join(__dirname, '../assets/packing.webp'),
        });
      }
      return r.fulfill({
        json: url.pathname === '/purchases/index.json' ? gallery : [],
        headers,
      });
    });
    await page.goto(site + '?view=liked#reviews=' + encodeURIComponent(fake));
    const tile = page.locator('.review-tile').first();
    await tile.waitFor();
    assert.equal(page.url(), site + '?view=liked');
    assert.equal(await page.locator('.review-tile').count(), 30);
    assert.equal(await tile.locator('strong').textContent(), 'הייתי מוותר');
    await tile.locator('[aria-pressed=true]').waitFor();
    const plain = page.locator('.review-tile').nth(1);
    await plain.locator('.review-open').click();
    await page.getByRole('heading', { name: 'פריט שמור' }).waitFor();
    assert.equal(
      await page.locator('#reviewDetails .review-toggle').count(),
      0,
    );
    assert.equal(await page.locator('#reviewDetails img').count(), 1);
    await page.keyboard.press('Escape');
    await tile.locator('.review-open').click();
    const dialog = page.locator('#reviewDetails[open]');
    await dialog.getByText(gallery[0].advice).waitFor();
    await dialog.locator('.review-toggle').click();
    assert.match(
      await dialog.locator('.review-frame>img').getAttribute('src'),
      /tryon.jpg$/,
    );
    for (const w of [1280, 950, 700, 390, 320]) {
      await page.setViewportSize({ width: w, height: 800 });
      assert.ok(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      );
      assert.ok(
        await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
      );
      if (process.env.WARDROBE_FIXTURES)
        await page.screenshot({ path: '/tmp/liked' + w + '.jpg' });
    }
    const buy = dialog.locator('.review-buy');
    await buy.click();
    await dialog.getByText('ניקוי הרקע נכשל.', { exact: false }).waitFor();
    assert.ok(await buy.isEnabled());
    await buy.evaluate((el) => {
      el.click();
      el.click();
    });
    await dialog.getByText('✓ קניתי').waitFor();
    assert.ok(await buy.isDisabled());
    assert.equal(purchases, 2);
    assert.equal(gallery[0].liked, true);
    await page.keyboard.press('Escape');
    await tile.getByText('✓ קניתי').waitFor();
    await page.locator('nav [data-page=items]').click();
    await page.locator('[data-item="sweater-007"] img').waitFor();
    await page.locator('nav [data-page=liked]').click();
    await tile.locator('[aria-pressed=true]').waitFor();
    assert.equal(patches, 0);
    await page.locator('nav [data-page=suitcase]').click();
    await page.locator('nav [data-page=liked]').click();
    await tile.getByText('✓ קניתי').waitFor();
    await tile.locator('.review-open').click();
    await dialog.locator('.review-heart').click();
    await page.locator('#reviewDetails[open]').waitFor({ state: 'detached' });
    assert.equal(patches, 1);
    assert.equal(await page.locator('.review-tile').count(), 29);
    assert.equal(
      await tile.locator('.review-open').getAttribute('aria-label'),
      'הגדלת פריט שמור',
    );
    expired = true;
    await tile.locator('.review-heart').click();
    await tile.locator('a.review-bot').waitFor();
    assert.equal(gallery[0].liked, false);
    const next = page.locator('.review-tile').nth(1);
    await next.locator('.review-buy').click();
    await next.locator('a.review-bot').waitFor();
    assert.equal(purchases, 2);
    assert.equal(documents, 1);
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
});
