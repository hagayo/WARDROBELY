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
    if (source?.close) source.close();
    source = mask = null;
    canvas.width = canvas.height = 0;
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
  async function decodePhoto(photo) {
    if (typeof createImageBitmap === 'function') {
      try {
        return await createImageBitmap(photo);
      } catch {
        /* try the browser image decoder */
      }
    }
    const url = URL.createObjectURL(photo);
    try {
      const decoded = new Image();
      decoded.src = url;
      await decoded.decode();
      return decoded;
    } catch {
      throw Error('decode');
    } finally {
      URL.revokeObjectURL(url);
    }
  }
  file.onchange = async () => {
    reset();
    const id = revision,
      photo = file.files[0];
    if (!photo) return;
    notice.textContent = 'מנקה את הרקע…';
    try {
      if (photo.size > 30 * 1024 * 1024) throw Error('size');
      const bitmap = await decodePhoto(photo);
      if (id !== revision) {
        bitmap.close?.();
        return;
      }
      if (bitmap.width * bitmap.height > 32000000) {
        bitmap.close?.();
        throw Error('resolution');
      }
      // Keep the decoded original as the only full-size source on mobile.
      source = bitmap;
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
      const input = document.createElement('canvas');
      input.width = input.height = 320;
      const c = input.getContext('2d');
      c.fillStyle = 'white';
      c.fillRect(0, 0, 320, 320);
      c.drawImage(source, 0, 0, 320, 320);
      const result = await new Promise((resolve, reject) => {
        worker = new Worker('js/mask.js?v=1');
        worker.onerror = () => reject(Error('worker'));
        worker.onmessage = (e) =>
          e.data ? resolve(e.data) : reject(Error('mask'));
        worker.postMessage(c.getImageData(0, 0, 320, 320).data);
      });
      if (id !== revision) return;
      worker.terminate();
      mask = result;
      if (!mask.some((n) => n > 0.5)) throw Error('no-item');
      draw();
      notice.textContent = '';
      token.disabled =
        save.disabled =
        canvas.hidden =
        $('#adjust').hidden =
        $('#auth').hidden =
          false;
    } catch (e) {
      if (id !== revision) return;
      reset();
      file.value = '';
      const failures = {
        resolution: 'התמונה גדולה מ־32 מגה פיקסל',
        size: 'יש לבחור תמונה עד 30MB',
        decode: 'הדפדפן לא הצליח לפתוח את התמונה. נסה קובץ JPG או PNG.',
        'no-item': 'לא זוהה פריט בתמונה. נסה תמונה ברורה על רקע אחיד.',
        worker:
          'הדפדפן לא הצליח להפעיל את ניקוי הרקע. נסה לפתוח את האתר בדפדפן חיצוני.',
        mask: 'הפעלת מודל ניקוי הרקע נכשלה. בדוק את החיבור ונסה שוב בדפדפן חיצוני.',
      };
      notice.textContent =
        failures[e.message] ||
        'ניקוי הרקע נכשל. נסה תמונה קטנה יותר בדפדפן חיצוני.';
    }
  };
  form.onsubmit = async (e) => {
    e.preventDefault();
    if (busy || !mask) return;
    busy = true;
    const key = token.value.trim().replace(/^Bearer\s+/i, '');
    token.value = '';
    for (const el of form.elements) el.disabled = true;
    notice.textContent = 'שומר בארון…';
    try {
      if (key.length < 32 || /[^\x20-\x7e]/.test(key)) throw Error('401');
      const image = await new Promise((resolve) =>
        canvas.toBlob(resolve, 'image/jpeg', 0.9),
      );
      if (!image) throw Error('memory');
      if (image.type !== 'image/jpeg') throw Error('jpeg');
      if (image.size > 12 * 1024 * 1024) throw Error('413');
      const data = new FormData();
      data.set('category', category.value);
      data.set('background', 'white');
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
      const failures = {
        401: 'מפתח הניהול לא התקבל. הזן את הערך של WARDROBE_ADMIN_TOKEN.',
        403: 'אין הרשאה להעלות פריט (403). בדוק את מפתח הניהול.',
        409: 'הארון עודכן במקביל. נסה לשמור שוב.',
        413: 'התמונה לאחר הניקוי גדולה מ־12MB.',
        415: 'השרת לא קיבל תמונת JPG תקינה. נסה לבחור את הקובץ מחדש.',
        503: 'האחסון אינו זמין כרגע. בדוק את הארון לפני ניסיון נוסף.',
        memory: 'אין די זיכרון ליצירת הקובץ. נסה תמונה קטנה יותר.',
        jpeg: 'הדפדפן אינו תומך בשמירת JPG.',
      };
      const code = /^\d{3}$/.test(err.message) ? ' (' + err.message + ')' : '';
      notice.textContent =
        failures[err.message] ||
        'השמירה לא אומתה' + code + '. רענן ובדוק את הארון לפני ניסיון נוסף.';
    } finally {
      busy = false;
      for (const el of form.elements) el.disabled = false;
    }
  };
})();
