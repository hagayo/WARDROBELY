(async () => {
  const panel = document.getElementById('style');
  const notice = panel.querySelector('#styleNotice');
  const access = panel.querySelector('#styleAccess');
  const article = panel.querySelector('article');
  const photo = article.querySelector('img');
  const url = new URL(location.href);
  const token = new URLSearchParams(url.hash.slice(1)).get('style');
  window.addEventListener('hashchange', () => {
    if (location.hash.startsWith('#style=')) location.reload();
  });
  // A normal visitor must not learn whether the owner already has a report.
  if (!token) {
    notice.textContent =
      'לצפייה באבחון השמור או להתחלת אבחון ראשון, פתח את הבוט בטלגרם.';
    access.hidden = false;
    return;
  }
  url.hash = '';
  url.searchParams.set('view', 'style');
  history.replaceState(null, '', url);
  let photoUrl;
  const expire = () => {
    if (photoUrl) URL.revokeObjectURL(photoUrl);
    photo.removeAttribute('src');
    article.hidden = true;
    article.replaceChildren();
    notice.hidden = false;
    notice.textContent = 'הקישור אינו בתוקף. אפשר לקבל קישור חדש בטלגרם.';
    access.hidden = false;
  };
  const expires = Number(token.split('.')[1]);
  if (
    !/^style-[a-f0-9]{24}\.\d{13}\.[A-Za-z0-9+/]{43}=$/.test(token) ||
    expires <= Date.now()
  )
    return expire();

  const controller = new AbortController();
  const close = () => {
    controller.abort();
    expire();
  };
  window.addEventListener('pagehide', close, { once: true });
  setTimeout(close, Math.min(600000, expires - Date.now()));
  document.addEventListener('visibilitychange', () => {
    if (Date.now() >= expires) close();
  });
  const get = (suffix = '') =>
    fetch('https://wardrobely-worker.hagayo.workers.dev/api/style' + suffix, {
      headers: { Authorization: 'Bearer ' + token },
      cache: 'no-store',
      credentials: 'omit',
      redirect: 'error',
      signal: AbortSignal.any([controller.signal, AbortSignal.timeout(15000)]),
    });
  function rows(selector, entries) {
    const list = panel.querySelector(selector);
    for (const { name, hex, reason } of entries) {
      const row = document.createElement('li');
      const title = document.createElement('strong');
      title.textContent = name;
      if (hex) {
        const sample = document.createElement('i');
        sample.style.backgroundColor = hex;
        const code = document.createElement('code');
        code.dir = 'ltr';
        code.textContent = hex;
        title.append(code);
        row.append(sample);
      }
      const text = document.createElement('p');
      text.textContent = reason;
      row.append(title, text);
      list.append(row);
    }
  }
  try {
    const response = await get();
    if (response.status === 401 || response.status === 404) return expire();
    if (!response.ok) throw Error();
    const result = await response.json();
    if (controller.signal.aborted) return;
    panel.querySelector('#summary').textContent = result.summary;
    rows('#colors', result.colors);
    rows('#styles', result.styles);
    article.hidden = false;
    notice.hidden = true;
    if (result.hasPhoto) {
      const image = await get('/photo');
      if (image.status === 401) return expire();
      if (!image.ok) throw Error();
      const blob = await image.blob();
      if (controller.signal.aborted) return;
      photo.src = photoUrl = URL.createObjectURL(blob);
      await photo.decode();
      if (!controller.signal.aborted) photo.parentElement.hidden = false;
    }
  } catch {
    if (controller.signal.aborted) return;
    notice.hidden = false;
    access.hidden = !article.hidden;
    notice.textContent = article.hidden
      ? 'טעינת האבחון נכשלה. פתח שוב את הקישור בטלגרם.'
      : 'טעינת ההדמיה נכשלה. האבחון וההמלצות זמינים כאן.';
  }
})();
