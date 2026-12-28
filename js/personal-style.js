(async () => {
  window.addEventListener('hashchange', () => {
    if (location.hash.startsWith('#style=')) location.reload();
  });
  const token = new URLSearchParams(location.hash.slice(1)).get('style');
  history.replaceState(null, '', location.pathname);
  const notice = document.querySelector('#notice');
  const article = document.querySelector('article');
  const photo = article.querySelector('img');
  let photoUrl;
  const expire = () => {
    if (photoUrl) URL.revokeObjectURL(photoUrl);
    photo.removeAttribute('src');
    article.hidden = true;
    article.replaceChildren();
    notice.hidden = false;
    notice.textContent = 'לצפייה באבחון, פתח קישור חדש דרך ״הארון שלי״ בטלגרם.';
  };
  const expires = Number(token?.split('.')[1]);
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
  const get = (suffix = '') =>
    fetch('https://wardrobely-worker.hagayo.workers.dev/api/style' + suffix, {
      headers: { Authorization: 'Bearer ' + token },
      cache: 'no-store',
      credentials: 'omit',
      redirect: 'error',
      signal: AbortSignal.any([controller.signal, AbortSignal.timeout(15000)]),
    });
  function rows(selector, entries) {
    const list = document.querySelector(selector);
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
    if (!response.ok) return expire();
    const result = await response.json();
    if (controller.signal.aborted) return;
    document.querySelector('#summary').textContent = result.summary;
    rows('#colors', result.colors);
    rows('#styles', result.styles);
    article.hidden = false;
    notice.hidden = true;
    if (result.hasPhoto) {
      const image = await get('/photo');
      if (image.status === 401 || image.status === 404) return expire();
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
    notice.textContent = article.hidden
      ? 'טעינת האבחון נכשלה. פתח שוב את הקישור בטלגרם.'
      : 'טעינת ההדמיה נכשלה. אפשר לצפות בה גם בטלגרם.';
  }
})();
