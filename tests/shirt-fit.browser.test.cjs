const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium } = require('playwright');

// Independently vary the cut, hem and shading, using only synthetic photos.
function shirt({
  left = 8,
  right = 8,
  shade = true,
  waist = 114,
  height = 320,
  color = '#2286a5',
  gap = false,
  top = 40,
} = {}) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="${height}" viewBox="0 0 400 320" preserveAspectRatio="none">
    <rect width="400" height="320" fill="white"/>
    <linearGradient id="shade" x2="0" y2="1">
      <stop offset=".74" stop-color="${color}"/>
      <stop offset=".86" stop-color="${shade ? '#12516b' : color}"/>
    </linearGradient>
    <path fill="url(#shade)" d="M160 ${top} H240 L260 60 L360 88 V139 L304 135 V176 L${200 + waist} 220 L304 258 L290 ${264 + right} H265 L245 264 H155 L135 ${264 + left} H110 L96 258 L${200 - waist} 220 L96 176 V135 L40 139 V88 L140 60 Z"/>
    ${gap ? '<rect x="178" y="145" width="44" height="160" fill="white"/>' : ''}
  </svg>`;
}

test('closet only straightens a confident draped shirt thumbnail and opens the original', async () => {
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH,
  });
  try {
    const page = await browser.newPage({
      viewport: { width: 1100, height: 800 },
    });
    page.setDefaultTimeout(5000);
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    const cases = {
      draped: {},
      flat: { height: 445, waist: 104, left: 0, right: 0, shade: false },
      wide: { left: 0, right: 0, shade: false },
      stripe: { left: 0, right: 0 },
      wrinkle: { right: 0 },
      unshaded: { shade: false },
      straightSides: { waist: 104 },
      lowContrast: { shade: false, color: '#f8f8f8' },
      disconnected: { gap: true },
      clipped: { top: 0 },
      noCors: {},
      sweater: {},
    };
    const items = Object.keys(cases).map((id) => ({
      id,
      category: id === 'sweater' ? 'sweaters' : 'shirts',
      image: 'wardrobe/' + id + '.jpg',
    }));
    const site = 'https://hagayo.github.io/WARDROBELY/';
    let attempts = 0;
    await page.route('**/*', (route) => {
      const url = new URL(route.request().url());
      if (url.hostname === 'hagayo.github.io')
        return route.fulfill({
          path: path.join(
            __dirname,
            '..',
            url.pathname.slice('/WARDROBELY/'.length) || 'index.html',
          ),
        });
      const headers = { 'Access-Control-Allow-Origin': new URL(site).origin };
      if (url.pathname === '/wardrobe/catalog.json')
        return route.fulfill({ headers, json: { items } });
      const id = items.find((i) => '/' + i.image === url.pathname)?.id;
      if (id === 'noCors' && ++attempts === 1)
        return route.abort('accessdenied');
      if (id)
        return route.fulfill({
          headers: id === 'noCors' ? {} : headers,
          contentType: 'image/svg+xml',
          body: shirt(cases[id]),
        });
      return route.fulfill({ headers, json: [] });
    });
    await page.goto(site + '?view=items');
    const imgs = page.locator('#items img');
    await page.waitForFunction(() =>
      document
        .querySelector('#items [data-item="draped"] img')
        ?.src.startsWith('data:image/png'),
    );
    await page.waitForFunction(() =>
      [...document.querySelectorAll('#items img')].every(
        (i) => i.complete && i.naturalWidth && !i.onload,
      ),
    );
    const records = await imgs.evaluateAll((nodes) =>
      nodes.map((img) => ({
        name: img.parentElement.dataset.item,
        src: img.src,
        url: img.parentElement.href,
      })),
    );
    assert.equal(records.length, items.length);
    assert.equal(attempts, 2);
    for (const { name, src, url } of records) {
      assert.ok(url.endsWith('/wardrobe/' + name + '.jpg'));
      if (name !== 'draped') assert.ok(src === url, name);
    }
    const corrected = page.locator('[data-item="draped"] img');
    // White margins, both sleeves present and hem straighter than the source.
    const metrics = await corrected.evaluate((img) => {
      const c = document.createElement('canvas'),
        size = (c.height = c.width = img.naturalWidth);
      const ctx = c.getContext('2d');
      ctx.drawImage(img, 0, 0);
      const { data } = ctx.getImageData(0, 0, size, size);
      const hem = Array(size).fill(-1);
      let top = size;
      for (let i = 0; i < size * size; i++)
        if (data[i * 4] < 185) {
          top = Math.min(top, Math.floor(i / size));
          hem[i % size] = Math.floor(i / size);
        }
      const base = [0.28, 0.5, 0.72].map((x) => hem[Math.round(size * x)]);
      return {
        top,
        size,
        first: hem.findIndex((y) => y >= 0),
        last: hem.findLastIndex((y) => y >= 0),
        end: Math.max(...hem),
        spread: Math.max(...base) - Math.min(...base),
      };
    });
    assert.ok(
      metrics.top > 0 &&
        metrics.end < metrics.size - 1 &&
        metrics.end - metrics.top > 0.8 * metrics.size,
    );
    assert.ok(
      metrics.first > 0 &&
        metrics.first < 0.15 * metrics.size &&
        metrics.last > 0.85 * metrics.size &&
        metrics.last < metrics.size - 1,
    );
    assert.ok(metrics.spread < 5);
    await corrected.click();
    assert.equal(
      await page.locator('main dialog img').getAttribute('src'),
      records[0].url,
    );
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
});
