(() => {
  const panel = document.getElementById('style');
  const notice = panel.querySelector('#styleNotice');
  const access = panel.querySelector('#styleAccess');
  const article = panel.querySelector('article');
  const photo = article.querySelector('img');
  const url = new URL(location.href);
  if (url.hash.startsWith('#style=')) {
    url.hash = '';
    url.searchParams.set('view', 'style');
    history.replaceState(null, '', url);
  }
  const endpoint = 'https://wardrobely-worker.hagayo.workers.dev/api/style';
  let loading = false;
  let loadedVersion;
  function rows(selector, entries) {
    const list = panel.querySelector(selector);
    list.replaceChildren();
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
  async function load() {
    if (panel.hidden || loading) return;
    loading = true;
    access.hidden = true;
    try {
      const response = await fetch(endpoint, {
        cache: 'no-store', credentials: 'omit', redirect: 'error',
        signal: AbortSignal.timeout(15000),
      });
      if (response.status === 404) {
        article.hidden = true;
        notice.textContent = 'עדיין אין אבחון שמור.';
        notice.hidden = access.hidden = false;
        return;
      }
      if (!response.ok) throw Error();
      const result = await response.json();
      panel.querySelector('#summary').textContent = result.summary;
      rows('#colors', result.colors);
      rows('#styles', result.styles);
      article.hidden = false;
      notice.hidden = true;
      if (!result.hasPhoto) {
        photo.parentElement.hidden = true;
        photo.removeAttribute('src');
        loadedVersion = undefined;
        return;
      }
      if (loadedVersion && loadedVersion === result.version) return;
      photo.parentElement.hidden = true;
      photo.src = endpoint + '/photo?version=' + encodeURIComponent(result.version);
      await photo.decode();
      loadedVersion = result.version;
      photo.parentElement.hidden = false;
    } catch {
      notice.hidden = false;
      notice.textContent = article.hidden
        ? 'טעינת האבחון נכשלה. אפשר לנסות שוב בפתיחה הבאה.'
        : photo.parentElement.hidden
          ? 'טעינת ההדמיה נכשלה. האבחון וההמלצות זמינים כאן.'
          : 'לא ניתן לרענן את האבחון כרגע.';
    } finally {
      loading = false;
    }
  }
  new MutationObserver(load).observe(panel, { attributes: true, attributeFilter: ['hidden'] });
  load();
})();
