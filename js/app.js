const mediaRoot = 'https://wardrobely-worker.hagayo.workers.dev/';
const $ = (selector) => document.querySelector(selector);
const requested = new URLSearchParams(location.search).get('view');
const tabs = [...document.querySelectorAll('nav button[data-page]')];
let page;
const today = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Asia/Jerusalem',
}).format(new Date());
const key = 'wardrobely:' + today;
const statusLine = $('[role=status]');
const dates = $('select');
const search = $('input');
let chosen;
try {
  chosen = localStorage.getItem(key);
} catch {}

function dateLabel(date) {
  return new Date(date + 'T12:00:00Z').toLocaleDateString('he-IL', {
    dateStyle: 'full',
    timeZone: 'Asia/Jerusalem',
  });
}
function normalize(text) {
  return text
    .toLowerCase()
    .replace(/['’׳]/g, '')
    .replace(/ם/g, 'מ')
    .replace(/ן/g, 'נ')
    .trim();
}
function selectLook(value) {
  chosen = value;
  for (const button of document.querySelectorAll('article button')) {
    const active = button.value === chosen;
    button.setAttribute('aria-pressed', String(active));
    button.textContent = active ? '✓ הבחירה שלי' : 'בחירת הלוק';
  }
}
function card({ base, batch, format, id, label, date }) {
  const article = document.createElement('article');
  const link = document.createElement('a');
  const image = new Image();
  image.alt = label || 'לוק ' + id;
  image.loading = 'lazy';
  link.href = base + 'archive/' + batch + '/outfit-' + id + '.' + format;
  image.src = link.href;
  link.append(image);
  article.append(link);
  if (page === 'today') {
    const button = document.createElement('button');
    button.value = batch === date + '-01' ? String(id) : batch + '/' + id;
    button.setAttribute('aria-label', 'בחירת הלוק: ' + image.alt);
    button.onclick = () => {
      selectLook(button.value);
      try {
        localStorage.setItem(key, chosen);
      } catch {
        statusLine.hidden = false;
        statusLine.textContent = 'הבחירה תישמר עד לרענון';
      }
    };
    article.append(button);
  }
  return article;
}
function render(groups) {
  const words = normalize(page === 'search' ? search.value : '').split(/\s+/);
  const phrase = words.join(' ');
  const exact =
    page === 'search' &&
    words.length > 1 &&
    [...groups.values()].some((items) =>
      items.some((item) => item.keywords.includes(phrase)),
    );
  const root = document.getElementById(page);
  root.replaceChildren();
  for (const [date, items] of groups) {
    if (page === 'today' && date !== today) continue;
    if (page === 'archive' && date !== dates.value) continue;
    const matches = items.filter((item) =>
      exact
        ? item.keywords.includes(phrase)
        : words.every((word) => item.keywords.includes(word)),
    );
    if (!matches.length) continue;
    if (page === 'search') {
      const heading = document.createElement('h2');
      heading.textContent = dateLabel(date);
      root.append(heading);
    }
    const row = document.createElement('section');
    row.append(...matches.map(card));
    root.append(row);
  }
  updateStatus();
  if (page === 'today') selectLook(chosen);
}
function showItems(catalog) {
  const root = document.getElementById(page);
  const shorts = (item) =>
    item.shorts ?? item.sourceFilename?.includes('-shorts-');
  const groups = [
    ['shirts', 'חולצות'],
    ['sweaters', 'סוודרים'],
    ['coats', 'מעילים'],
    ['pants', 'מכנסיים ארוכים', (name) => !shorts(name)],
    ['pants', 'מכנסיים קצרים', shorts],
    ['shoes', 'נעליים'],
  ];
  for (const [folder, title, include] of groups) {
    const files = catalog.items.filter((item) => item.category === folder);
    const names = include ? files.filter(include) : files;
    if (!names.length) continue;
    const heading = document.createElement('h2');
    heading.textContent = title;
    const grid = document.createElement('div');
    grid.className = 'items';
    names.forEach((item, i) => {
      const link = document.createElement('a');
      link.dataset.item = item.id;
      link.href = mediaRoot + item.image;
      const image = new Image();
      image.loading = 'lazy';
      image.alt = title + ' · ' + (i + 1);
      image.src = link.href;
      link.append(image);
      grid.append(link);
    });
    root.append(heading, grid);
  }
  updateStatus();
}

function indexLooks(batches) {
  const groups = new Map();
  for (const entry of batches.sort((a, b) =>
    b.batch.localeCompare(a.batch, 'en', { numeric: true }),
  )) {
    const { date, batch, format, outfits, labels } = entry;
    if (
      !/^\d{4}-\d{2}-\d{2}-\d+$/.test(batch) ||
      !['png', 'webp', 'jpg'].includes(format)
    )
      continue;
    if (!groups.has(date)) groups.set(date, []);
    outfits.forEach((id, i) => {
      const label = labels?.[i] || '';
      if (Number.isInteger(id))
        groups.get(date).push({
          date,
          base: entry.local ? new URL('.', document.baseURI).href : mediaRoot,
          batch,
          format,
          id,
          label,
          keywords: normalize(label + ' ' + date + ' ' + dateLabel(date)),
        });
    });
  }
  return groups;
}

const panels = [...document.querySelectorAll('main > div[id]')];
const sources = {
  looks: { path: 'archive/index.json', parse: indexLooks },
  items: { path: 'wardrobe/catalog.json', parse: (data) => data },
};

function sourceForPage() {
  return page === 'items' ? sources.items : sources.looks;
}

function updateStatus() {
  statusLine.hidden = document.getElementById(page).childElementCount > 0;
  statusLine.textContent =
    {
      today: 'עדיין אין הצעות להיום',
      items: 'אין עדיין פריטים',
    }[page] || 'לא נמצאו לוקים';
}

function display() {
  const source = sourceForPage();
  const ready = Boolean(source.data);
  $('time').hidden = page !== 'today';
  search.hidden = page !== 'search' || !ready;
  $('label').hidden = page !== 'archive' || !ready;
  if (!ready) {
    statusLine.hidden = false;
    statusLine.textContent = 'טוען…';
    if (source.failed) {
      const retry = document.createElement('button');
      retry.textContent = 'ניסיון חוזר';
      retry.onclick = () => loadSource(source);
      statusLine.replaceChildren('הטעינה נכשלה ', retry);
    }
    return;
  }
  const panel = document.getElementById(page);
  if (panel.dataset.ready) return updateStatus();
  if (page === 'items') showItems(source.data);
  else render(source.data);
  panel.dataset.ready = 'true';
}

async function readJson(url) {
  const response = await fetch(url, {
    cache: 'no-cache',
    signal: AbortSignal.timeout(15000),
  });
  if (!response.ok) throw Error('HTTP ' + response.status);
  return response.json();
}

// Temporary bridge while the daily job still publishes PNGs to Pages.
async function readArchive(path) {
  const [remote, local] = await Promise.allSettled([
    readJson(mediaRoot + path),
    readJson(path),
  ]);
  const hasRemote = Array.isArray(remote.value);
  if (!hasRemote && !Array.isArray(local.value))
    throw Error('Archive unavailable');
  const rows = (hasRemote ? remote.value : []).map((row) => ({
    ...row,
    local: false,
  }));
  const known = new Set(rows.map((row) => row.batch));
  for (const row of Array.isArray(local.value) ? local.value : []) {
    if (hasRemote && row.batch <= '2026-12-19-01') continue;
    if (!known.has(row.batch)) rows.push({ ...row, local: true });
  }
  return rows;
}

async function loadSource(source) {
  source.failed = false;
  if (source === sourceForPage()) display();
  try {
    const data =
      source === sources.looks
        ? await readArchive(source.path)
        : await readJson(mediaRoot + source.path);
    source.data = source.parse(data);
    if (source === sources.looks) {
      for (const date of source.data.keys())
        dates.add(new Option(dateLabel(date), date));
    }
  } catch (error) {
    source.failed = true;
    console.error(source.path, error);
  }
  if (source === sourceForPage()) display();
}

function switchView(tab) {
  if (page === tab.dataset.page) return;
  page = tab.dataset.page;
  $('#add').hidden = page !== 'items';

  for (const button of tabs) {
    if (button === tab) button.setAttribute('aria-current', 'page');
    else button.removeAttribute('aria-current');
  }
  for (const panel of panels) panel.hidden = panel.id !== page;
  display();
}

const preview = $('dialog');
$('main').addEventListener('click', (event) => {
  const link = event.target.closest('a');
  if (!link || event.ctrlKey || event.metaKey || event.shiftKey) return;
  event.preventDefault();
  const image = preview.querySelector('img');
  image.src = link.href;
  image.alt = link.querySelector('img').alt;
  preview.showModal();
});
preview.onclick = () => preview.close();
$('time').dateTime = today;
$('time').textContent = dateLabel(today);
search.oninput = () => render(sources.looks.data);
dates.onchange = () => render(sources.looks.data);
for (const tab of tabs) tab.onclick = () => switchView(tab);
switchView(tabs.find((tab) => tab.dataset.page === requested) || tabs[0]);
Object.values(sources).forEach(loadSource);

function registerItem(catalog) {
  sources.items.data = catalog;
  const panel = $('#items');
  panel.replaceChildren();
  delete panel.dataset.ready;
  display();
}
