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
    const home = 'https://hagayo.github.io/WARDROBELY/';
    const site = home + '?view=style';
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
    let authorized = true,
      missingPhoto = false;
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
            u.pathname.slice('/WARDROBELY/'.length) || 'index.html',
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
      if (['/archive/index.json', '/selections.json'].includes(u.pathname)) {
        assert.equal(request.headers().authorization, undefined);
        return r.fulfill({ headers, json: [] });
      }
      assert.equal(request.headers().authorization, 'Bearer ' + token);
      requests.push(u.pathname);
      if (!authorized) return r.fulfill({ headers, status: 401 });
      if (u.pathname === '/api/style')
        return r.fulfill({ headers, json: report });
      assert.equal(u.pathname, '/api/style/photo');
      if (missingPhoto) return r.fulfill({ headers, status: 404 });
      return r.fulfill({
        headers,
        contentType: 'image/svg+xml',
        body: '<svg xmlns="http://www.w3.org/2000/svg" width="900" height="300"><rect width="900" height="300" fill="#c6ced9"/></svg>',
      });
    });
    await page.goto(home);
    const tab = page.getByRole('button', { name: 'המלצות סטייל' });
    await tab.click();
    await page.getByText(/אבחון ראשון/).waitFor();
    assert.equal(
      await page.locator('#styleAccess').getAttribute('href'),
      'https://t.me/wardrobely_bot?start=wardrobely_style',
    );
    assert.equal(await page.locator('#style article').isVisible(), false);
    assert.equal(await tab.getAttribute('aria-current'), 'page');
    assert.deepEqual(requests, []);
    await page.goto(url);
    await page.locator('#style img').waitFor();
    await page.locator('nav [data-page=today]').click();
    assert.equal(await page.locator('#style article').isVisible(), false);
    await tab.click();
    assert.equal(await page.locator('#style article').isVisible(), true);
    assert.ok(
      await page.evaluate(
        () =>
          !JSON.stringify([localStorage, sessionStorage]).includes('style-'),
      ),
    );
    assert.equal(page.url(), site);
    assert.deepEqual(requests, ['/api/style', '/api/style/photo']);
    assert.equal(await page.locator('#summary').textContent(), report.summary);
    assert.equal(await page.locator('#summary b').count(), 0);
    assert.deepEqual(
      await page.locator('#style code').allTextContents(),
      colors.map((x) => x.hex),
    );
    assert.equal(await page.locator('#styles li').count(), 1);
    for (const width of [320, 390, 600, 701, 850, 1031, 1150, 1241, 1440]) {
      await page.setViewportSize({ width, height: 850 });
      assert.ok(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      );
      assert.ok(
        await page.evaluate(
          () =>
            document.dir === 'rtl' &&
            document.querySelector('#style img').naturalWidth === 900,
        ),
      );
      assert.ok(
        await page
          .locator('nav button')
          .evaluateAll((btns) =>
            btns.every((b) => b.scrollWidth <= b.clientWidth + 1),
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
    assert.equal(await page.locator('#style article').isVisible(), false);
    assert.equal(await page.locator('#style code').count(), 0);
    await page.clock.setFixedTime(now);
    report.hasPhoto = false;
    await page.goto('about:blank');
    await page.goto(home + 'style.html#style=' + encodeURIComponent(token));
    await page.waitForURL(site);
    await page.locator('#style article').waitFor();
    assert.equal(await page.locator('#style figure').isVisible(), false);
    assert.equal(requests.length, 3);
    missingPhoto = true;
    report.hasPhoto = true;
    await page.goto('about:blank');
    await page.goto(url);
    await page.getByText(/טעינת ההדמיה נכשלה/).waitFor();
    assert.equal(await page.locator('#style article').isVisible(), true);
    assert.equal(await page.locator('#style figure').isVisible(), false);
    assert.equal(requests.length, 5);
    authorized = false;
    await page.goto('about:blank');
    await page.goto(url);
    await page.getByText(/קישור חדש/).waitFor();
    assert.equal(await page.locator('#style article').isVisible(), false);
    assert.equal(requests.length, 6);
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
});
