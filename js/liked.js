const likedGallery = (() => {
  const root = document.getElementById('liked');
  const dialog = document.getElementById('reviewDetails');
  const fragment = new URLSearchParams(location.hash.slice(1));
  let ticket = fragment.get('hearts');
  if (ticket)
    history.replaceState(
      history.state,
      '',
      location.pathname + location.search,
    );
  let loadNumber = 0,
    base;
  const create = (tag, cls, text) => {
    const el = document.createElement(tag);
    if (cls) el.className = cls;
    if (text) el.textContent = text;
    return el;
  };
  function photo(row, kind) {
    const img = create('img');
    img.src = base + row[kind];
    img.alt =
      kind === 'original' ? row.garment : 'הדמיית מדידה של ' + row.garment;
    img.loading = 'lazy';
    return img;
  }
  function botLink(label) {
    const link = create('a', 'review-bot', label);
    link.href = 'https://t.me/WardrobelyBot?start=wardrobely_likes';
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    return link;
  }
  function heart(row, box) {
    const btn = create('button', 'review-heart');
    btn.dataset.review = row.id;
    const notice = create('div', 'review-notice');
    notice.setAttribute('role', 'status');
    box.append(notice);
    function sync() {
      for (const el of document.querySelectorAll(
        '[data-review="' + row.id + '"]',
      )) {
        el.textContent = row.liked ? '♥' : '♡';
        el.setAttribute('aria-pressed', String(row.liked));
        el.setAttribute(
          'aria-label',
          (row.liked ? 'הסרת לב מ' : 'סימון לב על ') + row.garment,
        );
        el.disabled = !!row.saving;
      }
    }
    btn.onclick = async () => {
      const login = () =>
        notice.replaceChildren(botLink('לסימון לב, פתח את הגלריה דרך הבוט'));
      if (!ticket || Number(ticket.split('.')[1]) <= Date.now()) return login();
      if (row.saving) return;
      row.saving = true;
      sync();
      notice.replaceChildren();
      try {
        const r = await fetch(base + 'api/purchases/' + row.id + '/like', {
          method: 'PATCH',
          headers: {
            Authorization: 'Bearer ' + ticket,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ liked: !row.liked }),
          redirect: 'error',
          signal: AbortSignal.timeout(12000),
        });
        if (r.status === 401) {
          ticket = null;
          return login();
        }
        if (!r.ok) throw Error();
        const data = await r.json();
        if (data.id !== row.id || typeof data.liked !== 'boolean')
          throw Error();
        row.liked = data.liked;
      } catch {
        notice.textContent = 'השמירה נכשלה. נסה שוב.';
      } finally {
        row.saving = false;
        sync();
      }
    };
    btn.textContent = row.liked ? '♥' : '♡';
    btn.setAttribute('aria-pressed', String(row.liked));
    btn.setAttribute(
      'aria-label',
      (row.liked ? 'הסרת לב מ' : 'סימון לב על ') + row.garment,
    );
    btn.disabled = !!row.saving;
    return btn;
  }
  function details(row) {
    const close = create('button', 'review-close', '×');
    close.setAttribute('aria-label', 'סגירה');
    close.onclick = () => dialog.close();
    const frame = create('div', 'review-frame');
    const title = create('h2', null, row.garment);
    title.id = 'reviewTitle';
    const copy = create('div', 'review-copy');
    const heading = create('div', 'review-heading');
    heading.append(title, heart(row, copy));
    copy.prepend(heading);
    copy.append(
      create('strong', null, row.verdict),
      create('p', null, row.advice),
    );
    function swap(kind) {
      const other = kind === 'original' ? 'tryon' : 'original';
      const small = create('button', 'review-toggle');
      small.append(
        photo(row, other),
        create('span', null, other === 'tryon' ? 'עליי' : 'הבגד'),
      );
      small.onclick = () => {
        swap(other);
        frame.querySelector('button').focus({ preventScroll: true });
      };
      frame.replaceChildren(photo(row, kind), small);
    }
    swap('original');
    dialog.replaceChildren(close, frame, copy);
    dialog.showModal();
    dialog.scrollTop = 0;
  }
  dialog.onclick = (e) => {
    if (e.target === dialog) dialog.close();
  };
  function tile(row) {
    const box = create('div', 'review-tile');
    const heading = create('div', 'review-heading');
    const open = create('button', 'review-open');
    open.setAttribute('aria-label', 'הגדלה והמלצה מלאה על ' + row.garment);
    open.append(photo(row, 'original'));
    open.onclick = () => details(row);
    heading.append(create('strong', null, row.verdict), heart(row, box));
    box.prepend(heading, create('p', null, row.summary), open);
    return box;
  }
  async function show(media) {
    const current = ++loadNumber;
    base = media;
    root.replaceChildren(create('p', null, 'טוען…'));
    try {
      const r = await fetch(base + 'purchases/index.json', {
        cache: 'no-store',
        signal: AbortSignal.timeout(15000),
      });
      if (!r.ok) throw Error();
      const data = await r.json();
      if (current !== loadNumber) return;
      if (!Array.isArray(data)) throw Error();
      const rows = data
        .slice(0, 30)
        .filter(
          (x) =>
            /^[a-f0-9]{24}$/.test(x.id) &&
            ['original', 'tryon'].every(
              (kind) => x[kind] === 'purchases/' + x.id + '/' + kind + '.jpg',
            ),
        );
      if (rows.length !== Math.min(data.length, 30)) throw Error();
      if (!rows.length) {
        const empty = create('p', null, 'עדיין לא בדקת בגדים. ');
        empty.append(botLink('לבדיקת בגד בטלגרם'));
        root.replaceChildren(empty);
        return;
      }
      const grid = create('div', 'review-grid');
      grid.append(...rows.map(tile));
      root.replaceChildren(grid);
    } catch {
      if (current !== loadNumber) return;
      const retry = create('button', null, 'ניסיון חוזר');
      retry.onclick = () => show(media);
      const error = create('p', null, 'לא ניתן לטעון את הבדיקות. ');
      error.append(retry);
      root.replaceChildren(error);
    }
  }
  return { show };
})();
