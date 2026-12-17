// Publish today.json with date YYYY-MM-DD and outfits [1,2,3,4] alongside daily/outfit-N.webp.
const gallery = document.querySelector('section');
const message = document.querySelector('[role=status]');
const clock = document.querySelector('time');

async function showOutfits() {
  const response = await fetch('today.json', {cache:'no-store'});
  if (!response.ok) throw new Error('Missing manifest');
  const {date, outfits, format} = await response.json();
  const today = new Intl.DateTimeFormat('sv-SE', {timeZone:'Asia/Jerusalem'}).format(new Date());
  clock.dateTime = today;
  clock.textContent = new Date(today+'T12:00:00Z').toLocaleDateString('he-IL', {
    timeZone:'Asia/Jerusalem', weekday:'long', day:'numeric', month:'long'
  });
  if (date !== today || !outfits.length) {
    message.textContent = 'עדיין אין הצעות להיום';
    return;
  }
  const key = 'wardrobely:' + today;
  const choices = new Map();
  function select(id) {
    for (const [number, button] of choices) {
      const active = number === id;
      button.setAttribute('aria-pressed', String(active));
      button.lastElementChild.textContent = active ? '✓ הבחירה שלי' : 'בחירה';
    }
  }
  for (const id of new Set(outfits)) {
    if (![1,2,3,4].includes(id)) continue;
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
    image.src = 'daily/outfit-' + id + (format === 'png' ? '.png?v=' : '.webp?v=') + today;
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

showOutfits().catch(() => { message.textContent = 'טעינת הגלריה נכשלה'; });
