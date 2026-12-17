const gallery = document.querySelector('section');
const message = document.querySelector('[role=status]');
const clock = document.querySelector('time');

async function showOutfits() {
  const response = await fetch('today.json', {cache:'no-store'});
  if (!response.ok) throw new Error('Missing manifest');
  const {date, outfits, format, batch} = await response.json();
  const today = new Intl.DateTimeFormat('sv-SE', {timeZone:'Asia/Jerusalem'}).format(new Date());
  clock.dateTime = today;
  clock.textContent = new Date(today+'T12:00:00Z').toLocaleDateString('he-IL', {
    timeZone:'Asia/Jerusalem', weekday:'long', day:'numeric', month:'long'
  });
  if (date !== today || !outfits.length) {
    message.textContent = 'עדיין אין הצעות להיום';
    return;
  }
  const key = 'wardrobely:' + (batch && !batch.endsWith('-01') ? batch : today);
  const choices = new Map();
  function select(id) {
    for (const [number, button] of choices) {
      const active = number === id;
      button.setAttribute('aria-pressed', String(active));
      button.lastElementChild.textContent = active ? '✓ הבחירה שלי' : 'בחירה';
    }
  }
  for (const id of new Set(outfits)) {
    if (![1,2,3].includes(id)) continue;
    const button = document.createElement('button');
    button.setAttribute('aria-label', 'שילוב ' + id);
    const image = new Image();
    image.alt = 'שילוב ' + id;
    image.onerror = () => {
      choices.delete(id);
      button.remove();
      if (!choices.size) {
        message.hidden = false;
        message.textContent = 'לא ניתן לטעון את התמונות';
      }
    };
    image.src = outfitUrl({batch, date, format}, id);
    button.append(image, document.createElement('span'));
    button.onclick = () => {
      select(id);
      try { localStorage.setItem(key, String(id)); }
      catch { message.hidden = false; message.textContent = 'הבחירה תישמר רק עד לרענון'; }
    };
    choices.set(id, button);
    gallery.append(button);
  }
  if (!choices.size) throw new Error('Invalid outfits');
  message.hidden = true;
  let selected;
  try { selected = Number(localStorage.getItem(key)); } catch {}
  select(selected);
}

function outfitUrl({batch, date, format}, id) {
  if (batch && !/^\d{4}-\d{2}-\d{2}-\d+$/.test(batch)) throw Error('Bad batch');
  const folder = batch ? 'archive/' + batch : 'daily';
  return folder + '/outfit-' + id + (format === 'png' ? '.png' : '.webp') + (batch ? '' : '?v=' + date);
}

async function showHistory() {
  document.title = 'ארכיון | WARDROBELY';
  const link = document.querySelector('header a');
  link.href = './';
  link.textContent = 'היום';
  clock.remove();
  gallery.remove();
  const response = await fetch('archive/index.json', {cache:'no-store'});
  if (!response.ok) throw Error('Missing history');
  const batches = await response.json();
  const history = document.getElementById('history');
  const formatter = new Intl.DateTimeFormat('he-IL', {dateStyle:'long', timeZone:'Asia/Jerusalem'});
  let lastDate;
  for (const entry of batches.sort((a,b) => b.batch.localeCompare(a.batch, 'en', {numeric:true}))) {
    if (entry.date !== lastDate) {
      const title = document.createElement('h2');
      title.textContent = formatter.format(new Date(entry.date + 'T12:00:00Z'));
      history.append(title);
      lastDate = entry.date;
    }
    const row = document.createElement('section');
    for (const id of entry.outfits) {
      const anchor = document.createElement('a');
      anchor.href = outfitUrl(entry, id);
      const image = new Image();
      image.loading = 'lazy';
      image.alt = 'שילוב ' + id + ' בתאריך ' + entry.date;
      image.src = anchor.href;
      anchor.append(image);
      row.append(anchor);
    }
    history.append(row);
  }
  message.hidden = !!history.childElementCount;
  message.textContent = 'הארכיון עדיין ריק';
}

(new URLSearchParams(location.search).get('view') === 'archive' ? showHistory() : showOutfits()).catch(() => { message.textContent = 'טעינת הגלריה נכשלה'; });
