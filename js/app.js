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
function selectLook(value) {
  chosen = value;
  for (const button of document.querySelectorAll('#today article button')) {
    const active = button.value === chosen;
    button.setAttribute('aria-pressed', String(active));
    button.textContent = active ? '✓ הבחירה שלי' : 'בחירת הלוק';
  }
}
function outfitUrl({ batch, format, id }) {
  return mediaRoot + 'archive/' + batch + '/outfit-' + id + '.' + format;
}
function card({ batch, format, id, label, date }) {
  const article = document.createElement('article');
  const link = document.createElement('a');
  const image = new Image();
  image.alt = label || 'לוק ' + id;
  image.loading = 'lazy';
  link.href = outfitUrl({ batch, format, id });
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
  const root = document.getElementById(page);
  root.replaceChildren();
  const items = groups.get(page === 'today' ? today : dates.value);
  if (items?.length) {
    const row = document.createElement('section');
    row.append(...items.map(card));
    root.append(row);
  }
  updateStatus();
  if (page === 'today') selectLook(chosen);
}
function loadShirtThumbnail(image, url) {
  image.crossOrigin = 'anonymous';
  image.onerror = () => {
    // If the media host disallows canvas access, fall back to a normal photo.
    image.onload = image.onerror = null;
    image.removeAttribute('crossorigin');
    image.src = url;
  };
  image.onload = async () => {
    image.onload = null;
    try {
      const { fitThumbnail } = await import('./shirt-fit.mjs?v=6.3.1');
      fitThumbnail(image);
    } catch {
      // The original is already visible. Enhancement is optional.
    }
  };
  image.src = url;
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
    ['accessories', 'אביזרים'],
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
      if (folder === 'shirts') loadShirtThumbnail(image, link.href);
      else image.src = link.href;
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
          batch,
          format,
          id,
          label,
          inspirationId: entry.inspirationId,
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
  if (['liked','inspirations','suitcase','style'].includes(page)) return null;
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
  const ready = Boolean(source?.data);
  $('time').hidden = page !== 'today';
  $('#modes').hidden = page !== 'inspirations';
  $('.tools > label').hidden = page !== 'archive' || !ready;
  if (page === 'liked') { statusLine.hidden=true; return likedGallery.show(mediaRoot); }
  if (page === 'inspirations') return showInspirations();
  if (page === 'suitcase' || page === 'style') {
    statusLine.hidden = true;
    return;
  }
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

async function readJson(url, optional = false) {
  const response = await fetch(url, {
    cache: 'no-cache',
    signal: AbortSignal.timeout(15000),
  });
  if (optional && response.status === 404) return [];
  if (!response.ok) throw Error('HTTP ' + response.status);
  return response.json();
}

// A recorded choice from Telegram takes precedence on the next page load.
// The existing local picker remains a preview and never gets admin rights.
async function loadChoice() {
  const before = chosen;
  try {
    const records = await readJson(mediaRoot + 'selections.json');
    const row = records.find((x) => x.date === today);
    if (!row || chosen !== before) return;
    selectLook(
      row.batch === today + '-01'
        ? String(row.outfit)
        : row.batch + '/' + row.outfit,
    );
  } catch {
    /* the gallery stays available when selections cannot be read */
  }
}

async function loadSource(source) {
  const revision = source.revision = (source.revision || 0) + 1;
  source.failed = false;
  if (source === sourceForPage()) display();
  try {
    const data = await readJson(mediaRoot + source.path);
    if (revision !== source.revision) return;
    if (source === sources.items) {
      if (!Array.isArray(data?.items)) throw Error('Invalid catalog');
      const panel = $('#items');
      panel.replaceChildren();
      delete panel.dataset.ready;
    }
    source.data = source.parse(data);
    if (source === sources.looks) {
      for (const date of source.data.keys())
        dates.add(new Option(dateLabel(date), date));
    }
  } catch (error) {
    if (revision !== source.revision) return;
    source.failed = true;
    console.error(source.path, error);
  }
  if (source === sourceForPage()) display();
}

const modes = [...document.querySelectorAll('#modes button')];
let mode = 'originals';
let viewRequest = 0;
const captions = {
  originals: 'תמונת ההשראה',
  tryons: 'אני בלוק המקורי',
  closet: 'אני בלוק דומה מהארון שלי',
};

async function libraryPhotos(kind) {
  const folder = 'inspirations/' + kind + '/';
  const rows = await readJson(mediaRoot + folder + 'index.json', true);
  return rows
    .filter(
      (row) =>
        typeof row.inspirationId === 'string' &&
        row.inspirationId &&
        row.image?.startsWith(folder) &&
        /^[a-zA-Z0-9_-]+\.jpg$/.test(row.image.slice(folder.length)),
    )
    .slice(0, 30)
    .map((row) => ({
      ...row,
      kind,
      url: mediaRoot + row.image,
    }));
}

function photoLink({ url, kind }) {
  const link = document.createElement('a');
  link.href = url;
  const image = new Image();
  image.loading = 'lazy';
  image.alt = captions[kind];
  image.src = url;
  link.append(image);
  return link;
}

async function comparisons() {
  const [originals, tryons, archive] = await Promise.all([
    libraryPhotos('originals'),
    libraryPhotos('tryons'),
    readJson(mediaRoot + sources.looks.path),
  ]);
  // Join by ID even when one of the independently retained photos has expired.
  const groups = new Map();
  function add(photo) {
    if (!photo.inspirationId) return;
    const id = photo.inspirationId;
    if (!groups.has(id)) groups.set(id, new Map());
    const group = groups.get(id);
    if (!group.has(photo.kind)) group.set(photo.kind, photo);
  }
  originals.forEach(add);
  tryons.forEach(add);
  for (const outfits of indexLooks(archive).values()) {
    for (const look of outfits)
      add({
        inspirationId: look.inspirationId,
        kind: 'closet',
        url: outfitUrl(look),
      });
  }
  const rows = [];
  for (const group of groups.values()) {
    if (group.size < 2) continue;
    const row = document.createElement('div');
    row.className = 'comparison';
    row.tabIndex = 0;
    row.setAttribute('role', 'group');
    row.setAttribute('aria-label', 'השוואת לוקים');
    for (const photo of group.values()) {
      const figure = document.createElement('figure');
      const caption = document.createElement('figcaption');
      caption.textContent = captions[photo.kind];
      figure.append(caption, photoLink(photo));
      row.append(figure);
    }
    rows.push(row);
  }
  return rows;
}

async function showInspirations() {
  const request = ++viewRequest;
  const root = $('#inspirations');
  root.replaceChildren();
  statusLine.hidden = false;
  statusLine.textContent = 'טוען…';
  try {
    const nodes =
      mode === 'compare'
        ? await comparisons()
        : (await libraryPhotos(mode)).map(photoLink);
    if (request !== viewRequest || page !== 'inspirations') return;
    root.classList.toggle('library', mode !== 'compare');
    root.append(...nodes);
    statusLine.hidden = nodes.length > 0;
    statusLine.textContent = {
      originals: 'עדיין אין תמונות השראה',
      tryons: 'חדר המדידות עדיין ריק',
      compare: 'עדיין אין לוקים להשוואה',
    }[mode];
  } catch {
    if (request !== viewRequest || page !== 'inspirations') return;
    const retry = document.createElement('button');
    retry.textContent = 'ניסיון חוזר';
    retry.onclick = showInspirations;
    statusLine.replaceChildren('טעינת ההשראות נכשלה ', retry);
  }
}

for (const button of modes)
  button.onclick = () => {
    if (button.dataset.mode === mode) return;
    mode = button.dataset.mode;
    for (const item of modes)
      item.setAttribute('aria-pressed', String(item === button));
    showInspirations();
  };

function switchView(tab) {
  if (page === tab.dataset.page) return;
  page = tab.dataset.page;
  $('#add').hidden = page !== 'items';

  for (const button of tabs) {
    if (button === tab) button.setAttribute('aria-current', 'page');
    else button.removeAttribute('aria-current');
  }
  for (const panel of panels) panel.hidden = panel.id !== page;
  if (page === 'items') return loadSource(sources.items);
  display();
}

document.addEventListener('wardrobe:changed', () => {
  if (page === 'items') loadSource(sources.items);
});
const preview = $('dialog');
$('main').addEventListener('click', (event) => {
  const link = event.target.closest('a');
  if (!link?.querySelector('img') || event.ctrlKey || event.metaKey || event.shiftKey) return;
  event.preventDefault();
  const image = preview.querySelector('img');
  image.src = link.href;
  image.alt = link.querySelector('img').alt;
  preview.showModal();
});
preview.onclick = () => preview.close();
$('time').dateTime = today;
$('time').textContent = dateLabel(today);
dates.onchange = () => render(sources.looks.data);
for (const tab of tabs) tab.onclick = () => switchView(tab);
switchView(
  tabs.find(
    (tab) =>
      tab.dataset.page === (requested === 'search' ? 'archive' : requested),
  ) || tabs[0],
);
loadSource(sources.looks);
loadChoice();

function registerItem(catalog) {
  sources.items.revision = (sources.items.revision || 0) + 1;
  sources.items.data = catalog;
  const panel = $('#items');
  panel.replaceChildren();
  delete panel.dataset.ready;
  display();
}
