const $ = selector => document.querySelector(selector);
const requested = new URLSearchParams(location.search).get('view');
const page = ['archive','search','items'].includes(requested) ? requested : 'today';
const tab = $('[data-page="' + page + '"]');
tab.setAttribute('aria-current', 'page');
document.title = tab.textContent + ' | WARDROBELY';
const today = new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Jerusalem'}).format(new Date());
const key = 'wardrobely:' + today;
const statusLine = $('[role=status]');
const dates = $('select');
const search = $('input');
let chosen;
try { chosen = localStorage.getItem(key); } catch {}

function dateLabel(date) {
  return new Date(date+'T12:00:00Z').toLocaleDateString('he-IL',{dateStyle:'full',timeZone:'Asia/Jerusalem'});
}
function normalize(text) {
  return text.toLowerCase().replace(/['’׳]/g,'').replace(/ם/g,'מ').replace(/ן/g,'נ').trim();
}
function selectLook(value) {
  chosen = value;
  for (const button of document.querySelectorAll('article button')) {
    const active = button.value === chosen;
    button.setAttribute('aria-pressed', String(active));
    button.textContent = active ? '✓ הבחירה שלי' : 'בחירת הלוק';
  }
}
function card({batch,format,id,label,date}) {
  const article = document.createElement('article');
  const link = document.createElement('a');
  const image = new Image();
  image.alt = label || 'לוק ' + id;
  image.loading = 'lazy';
  link.href = 'archive/' + batch + '/outfit-' + id + '.' + format;
  image.src = link.href;
  link.append(image);
  article.append(link);
  if (page === 'today') {
    const button = document.createElement('button');
    button.value = batch === date+'-01' ? String(id) : batch+'/'+id;
    button.setAttribute('aria-label','בחירת הלוק: '+image.alt);
    button.onclick = () => {
      selectLook(button.value);
      try { localStorage.setItem(key,chosen); }
      catch { statusLine.hidden=false; statusLine.textContent='הבחירה תישמר עד לרענון'; }
    };
    article.append(button);
  }
  return article;
}
function render(groups) {
  const words = normalize(search.value).split(/\s+/);
  const phrase = words.join(' ');
  const exact = page === 'search' && words.length > 1 &&
    [...groups.values()].some(items => items.some(item => item.keywords.includes(phrase)));
  const root = $('#looks');
  root.replaceChildren();
  for (const [date,items] of groups) {
    if (page === 'today' && date !== today) continue;
    if (page === 'archive' && date !== dates.value) continue;
    const matches = items.filter(item => exact ? item.keywords.includes(phrase) : words.every(word => item.keywords.includes(word)));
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
  statusLine.hidden = root.childElementCount > 0;
  statusLine.textContent = page === 'today' ? 'עדיין אין הצעות להיום' : 'לא נמצאו לוקים';
  if (page === 'today') selectLook(chosen);
}
async function showItems() {
  const response = await fetch('wardrobe/catalog.json', {cache:'no-store'});
  if (!response.ok) throw Error('Catalog unavailable');
  const catalog = await response.json();
  const root = $('#looks');
  const shorts = name => name.includes('-shorts-');
  const groups = [
    ['shirts','חולצות'], ['sweaters','סוודרים'], ['coats','מעילים'],
    ['pants','מכנסיים ארוכים', name => !shorts(name)],
    ['pants','מכנסיים קצרים', shorts], ['shoes','נעליים']
  ];
  for (const [folder,title,include] of groups) {
    const files = catalog[folder] || [];
    const names = include ? files.filter(include) : files;
    if (!names.length) continue;
    const heading = document.createElement('h2');
    heading.textContent = title;
    const grid = document.createElement('div');
    grid.className = 'items';
    names.forEach((name,i) => {
      const link = document.createElement('a');
      link.href = 'wardrobe/' + folder + '/' + encodeURIComponent(name);
      const image = new Image();
      image.loading = 'lazy';
      image.alt = title + ' · ' + (i+1);
      image.src = link.href;
      link.append(image);
      grid.append(link);
    });
    root.append(heading,grid);
  }
  statusLine.hidden = root.childElementCount > 0;
  statusLine.textContent = 'אין עדיין פריטים';
}

async function start() {
  if (page === 'items') return showItems();
  const response = await fetch('archive/index.json',{cache:'no-store'});
  if (!response.ok) throw Error('Archive unavailable');
  const batches = await response.json();
  const groups = new Map();
  for (const entry of batches.sort((a,b)=>b.batch.localeCompare(a.batch,'en',{numeric:true}))) {
    const {date,batch,format,outfits,labels} = entry;
    if (!/^\d{4}-\d{2}-\d{2}-\d+$/.test(batch) || !['png','webp'].includes(format)) continue;
    if (!groups.has(date)) groups.set(date,[]);
    outfits.forEach((id,i)=>{
      const label = labels?.[i] || '';
      if (Number.isInteger(id)) groups.get(date).push({date,batch,format,id,label,keywords:normalize(label+' '+date+' '+dateLabel(date))});
    });
  }
  if (page === 'today') {
    $('time').hidden = false;
    $('time').textContent = dateLabel(today);
  } else if (page === 'search') {
    search.hidden = false;
    search.oninput = () => render(groups);
  } else {
    $('label').hidden = false;
    for (const date of groups.keys()) dates.add(new Option(dateLabel(date),date));
    dates.onchange = () => render(groups);
  }
  render(groups);
}
start().catch(error => {
  console.error('WARDROBELY', error);
  statusLine.hidden = false;
  const retry = document.createElement('button');
  retry.textContent = 'ניסיון חוזר';
  retry.onclick = () => location.reload();
  statusLine.replaceChildren(page === 'items' ? 'טעינת הפריטים נכשלה ' : 'טעינת הלוקים נכשלה ', retry);
});
