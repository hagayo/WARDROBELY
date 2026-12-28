const { test } = require('node:test');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const path = require('node:path');

test('personal style: owner link, mobile and desktop, text fallback, expiry and no public report', async () => {
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH,
  });
  try {
    const page = await browser.newPage();
    page.setDefaultTimeout(5000);
    const site = 'https://hagayo.github.io/WARDROBELY/style.html';
    const now = Date.now();
    await page.clock.install({ time: now });
    const token =
      'style-' +
      'a'.repeat(24) +
      '.' +
      (now + 600000) +
      '.' +
      'a'.repeat(41) +
      '+/=';
    const url = site + '#style=' + encodeURIComponent(token);
    const errors = [],
      requests = [];
    const colors = ['#1B2741', '#75324F', '#23433D', '#653657', '#355783'].map(
      (hex, i) => ({
        name: 'גוון לדוגמה ' + (i + 1),
        hex,
        reason:
          'הסבר אישי על השפעת הגוון לעומת גוון קרוב ועל הניגודיות בין הבגד לעיניים.',
      }),
    );
    const report = {
      summary: 'אבחון אישי לדוגמה <b>פרטי</b>',
      colors,
      styles: [
        { name: 'סגנון לדוגמה', reason: 'הסבר על התאמת הצווארון לתווי הפנים.' },
      ],
      hasPhoto: true,
    };
    let authorized = true;
    page.on('pageerror', (e) => errors.push(e.message));
    await page.route('**/*', async (r) => {
      const request = r.request(),
        u = new URL(request.url());
      assert.ok(!u.search.includes('style-'));
      if (u.hostname === 'hagayo.github.io')
        return r.fulfill({
          path: path.join(
            __dirname,
            '..',
            u.pathname.slice('/WARDROBELY/'.length),
          ),
        });
      assert.equal(u.hostname, 'wardrobely-worker.hagayo.workers.dev');
      const headers = {
        'access-control-allow-origin': 'https://hagayo.github.io',
        'access-control-allow-headers': 'Authorization',
        'access-control-allow-methods': 'GET, OPTIONS',
      };
      if (request.method() === 'OPTIONS')
        return r.fulfill({ headers, status: 204 });
      assert.equal(request.headers().authorization, 'Bearer ' + token);
      requests.push(u.pathname);
      if (!authorized) return r.fulfill({ headers, status: 401 });
      if (u.pathname === '/api/style')
        return r.fulfill({ headers, json: report });
      assert.equal(u.pathname, '/api/style/photo');
      return r.fulfill({
        headers,
        contentType: 'image/svg+xml',
        body: '<svg xmlns="http://www.w3.org/2000/svg" width="900" height="300"><rect width="900" height="300" fill="#c6ced9"/></svg>',
      });
    });
    await page.goto(site);
    await page.getByText(/קישור חדש/).waitFor();
    assert.deepEqual(requests, []);
    await page.goto(url);
    await page.locator('img').waitFor();
    assert.equal(page.url(), site);
    assert.deepEqual(requests, ['/api/style', '/api/style/photo']);
    assert.equal(await page.locator('#summary').textContent(), report.summary);
    assert.equal(await page.locator('#summary b').count(), 0);
    assert.deepEqual(
      await page.locator('code').allTextContents(),
      colors.map((x) => x.hex),
    );
    assert.equal(await page.locator('#styles li').count(), 1);
    for (const width of [320, 390, 1440]) {
      await page.setViewportSize({ width, height: 850 });
      assert.ok(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      );
      assert.ok(
        await page.evaluate(
          () =>
            document.dir === 'rtl' && document.images[0].naturalWidth === 900,
        ),
      );
      if (process.env.STYLE_SCREENSHOTS)
        await page.screenshot({
          path: path.join(
            process.env.STYLE_SCREENSHOTS,
            'style-' + width + '.png',
          ),
          fullPage: true,
        });
    }
    await page.clock.fastForward(601000);
    assert.equal(await page.locator('article').isVisible(), false);
    assert.equal(await page.locator('code').count(), 0);
    await page.clock.setFixedTime(now);
    report.hasPhoto = false;
    await page.goto('about:blank');
    await page.goto(url);
    await page.locator('article').waitFor();
    assert.equal(await page.locator('figure').isVisible(), false);
    assert.equal(requests.length, 3);
    authorized = false;
    await page.goto('about:blank');
    await page.goto(url);
    await page.getByText(/קישור חדש/).waitFor();
    assert.equal(await page.locator('article').isVisible(), false);
    assert.equal(requests.length, 4);
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
});
