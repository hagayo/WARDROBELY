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
  if (
    requested === 'items' &&
    new URLSearchParams(location.search).get('add') === '1'
  ) {
    $('#add').click();
    const url = new URL(location.href);
    url.searchParams.delete('add');
    history.replaceState(null, '', url);
  }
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
      if (bitmap.width * bitmap.height > 32000000) {
        bitmap.close();
        throw Error('resolution');
      }
      const ratio = 1;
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
          e.message === 'resolution'
            ? 'התמונה גדולה מ־32 מגה פיקסל'
            : e.message === 'size'
              ? 'יש לבחור תמונה עד 30MB'
              : 'ניקוי הרקע נכשל. נסה שוב עם תמונת JPG או PNG ברורה.';
    }
  };
  form.onsubmit = async (e) => {
    e.preventDefault();
    if (busy || !mask) return;
    busy = true;
    const key = token.value.trim();
    token.value = '';
    for (const el of form.elements) el.disabled = true;
    notice.textContent = 'שומר בארון…';
    try {
      const image = await new Promise((resolve) =>
        canvas.toBlob(resolve, 'image/jpeg', 0.9),
      );
      if (image?.type !== 'image/jpeg') throw Error('jpeg');
      if (image.size > 12 * 1024 * 1024) throw Error('413');
      const data = new FormData();
      data.set('category', category.value);
      data.set('image', image, 'item.jpg');
      const response = await fetch(mediaRoot + 'api/items', {
        method: 'POST',
        redirect: 'error',
        credentials: 'omit',
        headers: { Authorization: 'Bearer ' + key },
        body: data,
      });
      if (!response.ok) throw Error(String(response.status));
      const { catalog, id: path } = await response.json();
      registerItem(catalog);
      dialog.close();
      document
        .querySelector('#items a[data-item="' + path + '"]')
        ?.scrollIntoView({ block: 'center' });
    } catch (err) {
      notice.textContent = ['401', '403', '404'].includes(err.message)
        ? 'בדוק את מפתח ניהול הארון.'
        : err.message === '413'
          ? 'התמונה לאחר הניקוי גדולה מ־12MB'
          : err.message === 'jpeg'
            ? 'הדפדפן אינו תומך בשמירת JPG.'
            : 'השמירה לא אומתה. רענן ובדוק את הארון לפני ניסיון נוסף.';
    } finally {
      busy = false;
      for (const el of form.elements) el.disabled = false;
    }
  };
})();
