(() => {
  const dialog = $('#upload'),
    form = $('#itemForm'),
    file = $('#photo'),
    canvas = $('#result'),
    slider = $('#threshold'),
    save = $('#save'),
    notice = $('#notice'),
    token = $('#access'),
    category = $('#category');
  let worker,
    source,
    mask,
    busy = false,
    revision = 0;
  function reset() {
    revision++;
    worker?.terminate();
    source = mask = null;
    token.value = '';
    token.disabled =
      save.disabled =
      canvas.hidden =
      $('#adjust').hidden =
      $('#auth').hidden =
        true;
    notice.textContent = '';
    slider.value = 22;
  }
  $('#add').onclick = () => {
    form.reset();
    reset();
    dialog.showModal();
  };
  $('#cancel').onclick = () => dialog.close();
  dialog.oncancel = (e) => {
    if (busy) e.preventDefault();
  };
  dialog.onclose = reset;
  function draw() {
    const small = document.createElement('canvas');
    small.width = small.height = 320;
    const c = small.getContext('2d'),
      pixels = c.createImageData(320, 320);
    for (let i = 0; i < mask.length; i++)
      pixels.data[4 * i + 3] = 255 * ((mask[i] - slider.value / 100) * 8 + 0.5);
    c.putImageData(pixels, 0, 0);
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(small, 0, 0, canvas.width, canvas.height);
    ctx.globalCompositeOperation = 'source-in';
    ctx.drawImage(source, 0, 0);
    ctx.globalCompositeOperation = 'destination-over';
    ctx.fillStyle = 'white';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.globalCompositeOperation = 'source-over';
  }
  slider.oninput = draw;
  file.onchange = async () => {
    reset();
    const id = revision,
      photo = file.files[0];
    if (!photo) return;
    notice.textContent = 'מנקה את הרקע…';
    try {
      if (photo.size > 30 * 1024 * 1024) throw Error('size');
      const bitmap = await createImageBitmap(photo);
      if (id !== revision) {
        bitmap.close();
        return;
      }
      const ratio = Math.min(1, 1280 / Math.max(bitmap.width, bitmap.height));
      source = document.createElement('canvas');
      source.width = canvas.width = Math.max(
        1,
        Math.round(bitmap.width * ratio),
      );
      source.height = canvas.height = Math.max(
        1,
        Math.round(bitmap.height * ratio),
      );
      const ctx = source.getContext('2d');
      ctx.fillStyle = 'white';
      ctx.fillRect(0, 0, source.width, source.height);
      ctx.drawImage(bitmap, 0, 0, source.width, source.height);
      bitmap.close();
      const input = document.createElement('canvas');
      input.width = input.height = 320;
      const c = input.getContext('2d');
      c.drawImage(source, 0, 0, 320, 320);
      const result = await new Promise((resolve, reject) => {
        worker = new Worker('js/mask.js?v=1');
        worker.onerror = reject;
        worker.onmessage = (e) =>
          e.data ? resolve(e.data) : reject(Error('mask'));
        worker.postMessage(c.getImageData(0, 0, 320, 320).data);
      });
      if (id !== revision) return;
      worker.terminate();
      mask = result;
      if (!mask.some((n) => n > 0.5)) throw Error('mask');
      draw();
      notice.textContent = '';
      token.disabled =
        save.disabled =
        canvas.hidden =
        $('#adjust').hidden =
        $('#auth').hidden =
          false;
    } catch (e) {
      if (id === revision)
        notice.textContent =
          e.message === 'size'
            ? 'יש לבחור תמונה עד 30MB'
            : 'ניקוי הרקע נכשל. נסה שוב עם תמונת JPG או PNG ברורה.';
    }
  };
  async function publish(key, kind, content) {
    async function api(path, body, method = 'POST') {
      const response = await fetch(
        'https://api.github.com/repos/hagayo/WARDROBELY/' + path,
        {
          method: body ? method : 'GET',
          cache: 'no-store',
          redirect: 'error',
          headers: {
            Authorization: 'Bearer ' + key,
            'Content-Type': 'application/json',
          },
          body: body ? JSON.stringify(body) : undefined,
        },
      );
      if (!response.ok) throw Error(String(response.status));
      return response.json();
    }
    const head = await api('commits/main');
    const raw = await api('contents/wardrobe/catalog.json?ref=' + head.sha);
    const catalog = JSON.parse(
      new TextDecoder().decode(
        Uint8Array.from(atob(raw.content), (c) => c.charCodeAt(0)),
      ),
    );
    const folder = kind === 'shorts' ? 'pants' : kind;
    if (!Array.isArray(catalog[folder])) throw Error('catalog');
    const name = Date.now() + '-' + kind + '-' + crypto.randomUUID() + '.webp';
    const path = 'wardrobe/' + folder + '/' + name;
    catalog[folder].push(name);
    const blob = await api('git/blobs', { content, encoding: 'base64' });
    const tree = await api('git/trees', {
      base_tree: head.commit.tree.sha,
      tree: [
        { path, mode: '100644', type: 'blob', sha: blob.sha },
        {
          path: 'wardrobe/catalog.json',
          mode: '100644',
          type: 'blob',
          content: JSON.stringify(catalog, null, 2) + '\n',
        },
      ],
    });
    const commit = await api('git/commits', {
      message: 'Add wardrobe item: ' + kind,
      tree: tree.sha,
      parents: [head.sha],
    });
    await api(
      'git/refs/heads/main',
      { sha: commit.sha, force: false },
      'PATCH',
    );
    return { catalog, path };
  }
  form.onsubmit = async (e) => {
    e.preventDefault();
    if (busy || !mask) return;
    busy = true;
    const key = token.value.trim();
    token.value = '';
    for (const el of form.elements) el.disabled = true;
    notice.textContent = 'שומר בארון…';
    try {
      let url = canvas.toDataURL('image/webp', 0.86);
      if (!url.startsWith('data:image/webp;')) throw Error('webp');
      if (url.length > 700000) url = canvas.toDataURL('image/webp', 0.72);
      const { catalog, path } = await publish(
        key,
        category.value,
        url.split(',')[1],
      );
      registerItem(catalog, path, url);
      dialog.close();
      document
        .querySelector('#items a[data-item="' + path + '"]')
        ?.scrollIntoView({ block: 'center' });
    } catch (err) {
      notice.textContent = ['401', '403', '404'].includes(err.message)
        ? 'בדוק את האסימון והרשאת הכתיבה למאגר.'
        : err.message === 'webp'
          ? 'הדפדפן אינו תומך בשמירת WebP.'
          : 'השמירה לא אומתה. רענן ובדוק את הארון לפני ניסיון נוסף.';
    } finally {
      busy = false;
      for (const el of form.elements) el.disabled = false;
    }
  };
})();
