const likedGallery = (() => {
  const root = document.getElementById('liked');
  const dialog = document.getElementById('reviewDetails');
  const fragment = new URLSearchParams(location.hash.slice(1));
  let ticket = fragment.get('reviews') || fragment.get('hearts');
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
        if (!row.liked) {
          if (
            dialog.open &&
            dialog.querySelector('[data-review="' + row.id + '"]')
          )
            dialog.close();
          root
            .querySelector('[data-review="' + row.id + '"]')
            ?.closest('.review-tile')
            ?.remove();
          if (!root.querySelector('.review-tile')) emptyGallery();
        }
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
  const pendingPurchases = new Set();
  const confirmedPurchases = new Map();
  function buy(row, box) {
    row.itemId ||= confirmedPurchases.get(row.id);
    const button = create('button', 'review-buy');
    button.dataset.buy = row.id;
    const notice = create('div', 'review-notice');
    notice.setAttribute('role', 'status');
    notice.dataset.purchaseNotice = row.id;
    box.append(notice);
    function render(el) {
      const busy = pendingPurchases.has(row.id);
      el.textContent = row.itemId ? '✓ קניתי' : busy ? 'מוסיף…' : 'קניתי';
      el.disabled = !!row.itemId || busy;
      el.setAttribute('aria-busy', String(busy));
      el.setAttribute('aria-label', el.textContent + ' · ' + row.garment);
    }
    function sync() {
      document.querySelectorAll('[data-buy="' + row.id + '"]').forEach(render);
    }
    function login() {
      notice.replaceChildren(botLink('לסימון קנייה, פתח את הגלריה דרך הבוט'));
    }
    async function save(category) {
      if (
        !ticket?.startsWith('reviews.') ||
        Number(ticket.split('.')[1]) <= Date.now()
      )
        return login();
      if (pendingPurchases.has(row.id) || row.itemId) return;
      pendingPurchases.add(row.id);
      sync();
      for (const el of document.querySelectorAll(
        '[data-purchase-notice="' + row.id + '"]',
      ))
        el.replaceChildren();
      try {
        const response = await fetch(
          base + 'api/purchases/' + row.id + '/buy',
          {
            method: 'POST',
            headers: {
              Authorization: 'Bearer ' + ticket,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({ category }),
            redirect: 'error',
            signal: AbortSignal.timeout(row.wornByPerson ? 210000 : 60000),
          },
        );
        if (response.status === 401) {
          ticket = null;
          return login();
        }
        if (response.status === 422) {
          const select = document.getElementById('category').cloneNode(true);
          select.removeAttribute('id');
          select.value = '';
          select.onchange = () => {
            if (select.value) save(select.value);
          };
          notice.replaceChildren(select);
          select.focus();
          return;
        }
        if (response.status === 404) {
          notice.textContent = 'הצילום כבר לא זמין.';
          return;
        }
        if ([409,424,429].includes(response.status)) {
          notice.textContent = {
            409: 'הבקשה בטיפול או שהארון השתנה.',
            424: 'חילוץ הבגד נכשל. הארון לא השתנה.',
            429: 'מכסת הבקשות החודשית נוצלה.',
          }[response.status];
          return;
        }
        if (response.status === 502) {
          notice.textContent = 'ניקוי הרקע נכשל. נסה שוב.';
          return;
        }
        if (!response.ok) throw Error();
        const data = await response.json();
        if (data.id !== row.id || !data.itemId) throw Error();
        row.itemId = data.itemId;
        confirmedPurchases.set(row.id, data.itemId);
        document.dispatchEvent(new Event('wardrobe:changed'));
      } catch {
        notice.textContent = 'השמירה לא אומתה. אפשר לנסות שוב.';
      } finally {
        pendingPurchases.delete(row.id);
        sync();
      }
    }
    button.onclick = () => save();
    render(button);
    return button;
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
    if (row.verdict) copy.append(create('strong', null, row.verdict));
    if (row.advice) copy.append(create('p', null, row.advice));
    copy.append(buy(row, copy));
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
    if (row.tryon) swap('original');
    else frame.append(photo(row, 'original'));
    dialog.replaceChildren(close, frame, copy);
    dialog.showModal();
    dialog.scrollTop = 0;
  }
  dialog.onclick = (e) => {
    if (e.target === dialog) dialog.close();
  };
  function tile(row) {
    const box = create('div', 'review-tile');
    const open = create('button', 'review-open');
    open.setAttribute(
      'aria-label',
      (row.tryon ? 'הגדלה והמלצה מלאה על ' : 'הגדלת ') + row.garment,
    );
    open.append(photo(row, 'original'));
    open.onclick = () => details(row);
    const actions = create('div', 'review-actions');
    actions.append(buy(row, box), heart(row, box));
    if (row.verdict) {
      const heading = create('div', 'review-heading');
      heading.append(create('strong', null, row.verdict));
      box.prepend(heading, create('p', null, row.summary));
    }
    box.append(open, actions);
    return box;
  }
  function emptyGallery() {
    const empty = create('p', null, 'עדיין אין בגדים שמורים. ');
    empty.append(botLink('לפתיחת הבוט'));
    root.replaceChildren(empty);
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
      const rows = data.filter((row) => row.liked === true).slice(0, 30);
      if (
        !rows.every(
          (x) =>
            /^[a-f0-9]{24}$/.test(x.id) &&
            x.original === 'purchases/' + x.id + '/original.jpg' &&
            (x.tryon == null || x.tryon === 'purchases/' + x.id + '/tryon.jpg'),
        )
      )
        throw Error();
      if (!rows.length) return emptyGallery();
      const grid = create('div', 'review-grid');
      grid.append(...rows.map(tile));
      root.replaceChildren(grid);
    } catch {
      if (current !== loadNumber) return;
      const retry = create('button', null, 'ניסיון חוזר');
      retry.onclick = () => show(media);
      const error = create('p', null, 'לא ניתן לטעון את הבגדים השמורים. ');
      error.append(retry);
      root.replaceChildren(error);
    }
  }
  return { show };
})();
