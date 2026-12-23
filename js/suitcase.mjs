import {
  limits,
  israelDate,
  addDays,
  buildItinerary,
  findCities,
  placeLabel,
  loadTripWeather,
  summarizeVisit,
  recommendPacking,
} from './trip-planner.mjs?v=6.0';
const form = document.querySelector('#tripForm');
const start = document.querySelector('#tripStart');
const laundry = document.querySelector('#tripLaundry');
const stops = document.querySelector('#tripStops');
const add = document.querySelector('#tripAdd');
const generate = document.querySelector('#tripGenerate');
const total = document.querySelector('#tripTotal');
const status = document.querySelector('#tripStatus');
const result = document.querySelector('#tripResult');
const mediaRoot = 'https://wardrobely-worker.hagayo.workers.dev/';
const regionNames = new Intl.DisplayNames(['he'], { type: 'region' });
// ISO 3166-1 alpha-2 territories. No external country database needed.
const codes =
  'AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HM HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG UM US UY UZ VA VC VE VG VI VN VU WF WS YE YT ZA ZM ZW'.split(
    ' ',
  );
const countries = codes
  .map((code) => [code, regionNames.of(code)])
  .sort((a, b) => a[1].localeCompare(b[1], 'he'));
const rows = [];
let generation,
  serial = 0;
const node = (tag, text, cls) => {
  const el = document.createElement(tag);
  if (text !== undefined) el.textContent = text;
  if (cls) el.className = cls;
  return el;
};
const dateFormat = new Intl.DateTimeFormat('he-IL', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  timeZone: 'UTC',
});
const spanText = (a, b) =>
  dateFormat.formatRange(
    new Date(a + 'T12:00:00Z'),
    new Date(b + 'T12:00:00Z'),
  );
function say(text = '', error = false) {
  status.textContent = text;
  status.hidden = !text;
  status.classList.toggle('trip-error', error);
}
function invalidate() {
  if (generation) {
    generation.abort();
    generation = null;
  }
  result.hidden = true;
  result.replaceChildren();
  generate.disabled = false;
  say();
}
function updateTotal() {
  let cursor = start.value,
    count = 0,
    valid = Boolean(cursor);
  for (const row of rows) {
    const days = Number(row.days.value);
    const ok = Number.isInteger(days) && days >= 1 && days <= limits.days;
    count += ok ? days : 0;
    if (valid && ok) {
      try {
        const end = addDays(cursor, days - 1);
        row.range.textContent = spanText(cursor, end);
        cursor = addDays(end, 1);
      } catch {
        valid = false;
        row.range.textContent = '';
      }
    } else {
      valid = false;
      row.range.textContent = '';
    }
    row.remove.disabled = rows.length === 1;
    row.remove.hidden = rows.length === 1;
  }
  total.textContent = count === 1 ? 'יום אחד' : count ? count + ' ימים' : '';
  total.classList.toggle('trip-error', count > limits.days);
  add.disabled = rows.length >= limits.stops;
}
function label(text, input, cls) {
  const el = node('label', undefined, cls);
  el.append(node('span', text), input);
  return el;
}
function addStop() {
  if (rows.length >= limits.stops) return;
  invalidate();
  const id = ++serial;
  const row = node('div', undefined, 'trip-stop');
  const country = node('select');
  country.required = true;
  country.setAttribute('aria-label', 'ארץ');
  country.add(new Option('בחירת ארץ', ''));
  for (const [code, name] of countries) country.add(new Option(name, code));
  const city = node('input');
  city.type = 'search';
  city.placeholder = 'שם העיר';
  city.maxLength = 100;
  city.required = true;
  city.disabled = true;
  city.autocomplete = 'off';
  city.setAttribute('aria-label', 'עיר');
  const matches = node('select');
  matches.hidden = true;
  matches.setAttribute('aria-label', 'בחר עיר מתוצאות החיפוש');
  const cityStatus = node('div', undefined, 'city-status trip-error');
  cityStatus.setAttribute('aria-live', 'polite');
  const cityField = node('div', undefined, 'trip-city');
  const cityLabel = node('label', 'עיר');
  city.id = 'tripCity' + id;
  cityLabel.htmlFor = city.id;
  cityField.append(cityLabel, city, matches, cityStatus);
  const days = node('input');
  days.type = 'number';
  days.min = 1;
  days.max = limits.days;
  days.step = 1;
  days.required = true;
  days.value = 1;
  const range = node('output', undefined, 'trip-range');
  const remove = node('button', '×', 'trip-remove');
  remove.type = 'button';
  remove.setAttribute('aria-label', 'הסרת יעד');
  row.append(
    label('ארץ', country, 'trip-country'),
    cityField,
    label('ימים', days, 'trip-days'),
    remove,
    range,
  );
  const state = {
    row,
    country,
    city,
    days,
    range,
    remove,
    place: null,
    resolve,
  };
  rows.push(state);
  stops.append(row);
  function clearCity() {
    state.place = null;
    matches.hidden = true;
    matches.replaceChildren();
    cityStatus.textContent = '';
    city.removeAttribute('aria-invalid');
    invalidate();
  }
  country.onchange = () => {
    city.disabled = !country.value;
    city.value = '';
    clearCity();
  };
  city.oninput = clearCity;
  cityStatus.id = 'tripStatus' + id;
  city.setAttribute('aria-describedby', cityStatus.id);
  city.minLength = 2;
  matches.onchange = () => {
    state.place = state.hits[Number(matches.value) - 1] || null;
    cityStatus.textContent = '';
    invalidate();
  };
  async function resolve(signal) {
    if (state.place) return;
    if (!matches.hidden) return matches;
    city.removeAttribute('aria-invalid');
    cityStatus.textContent = '';
    let hits;
    try {
      hits = await findCities(city.value, country.value, { signal });
    } catch {
      if (signal.aborted) return;
      cityStatus.textContent = 'חיפוש העיר נכשל. אפשר לנסות שוב.';
      return city;
    }
    if (signal.aborted) return;
    if (!hits.length) {
      cityStatus.textContent = 'לא נמצאה עיר במדינה שבחרת. נסה שם באנגלית.';
      city.setAttribute('aria-invalid', 'true');
      return city;
    }
    if (hits.length === 1) {
      state.place = hits[0];
      return;
    }
    state.hits = hits;
    matches.add(new Option('איזו עיר מתוך הרשימה?', ''));
    hits.forEach((p, i) =>
      matches.add(new Option(placeLabel(p), String(i + 1))),
    );
    matches.hidden = false;
    return matches;
  }
  days.oninput = () => {
    invalidate();
    updateTotal();
  };
  remove.onclick = () => {
    rows.splice(rows.indexOf(state), 1);
    row.remove();
    invalidate();
    updateTotal();
  };
  updateTotal();
}
function render(visits, itinerary, packing) {
  const head = node('h2', 'המזוודה שלך');
  const trip = node(
    'p',
    spanText(itinerary.start, itinerary.end) +
      ' · ' +
      (itinerary.total === 1 ? 'יום אחד' : itinerary.total + ' ימים'),
    'trip-summary',
  );
  const weatherList = node('div', undefined, 'trip-weather');
  let seasonal = false,
    fallback = false;
  for (const visit of visits) {
    const w = summarizeVisit(visit);
    seasonal ||= w.source !== 'forecast';
    fallback ||= w.forecastFailed;
    const block = node('div', undefined, 'trip-weather-row');
    const title = node('strong', visit.place.name + ', ' + visit.place.country);
    const dates = node(
      'span',
      spanText(visit.start, visit.end) +
        ' · ' +
        (visit.days === 1 ? 'יום אחד' : visit.days + ' ימים'),
    );
    const temps = node(
      'span',
      w.min +
        '° עד ' +
        w.max +
        '° · מורגש ' +
        w.feelsMin +
        '° עד ' +
        w.feelsMax +
        '°',
      'trip-temperatures',
    );
    const source = {
      forecast: 'תחזית',
      seasonal: 'טווח עונתי',
      mixed: 'תחזית + טווח עונתי',
    }[w.source];
    const conditions = [
      source,
      w.snowy ? 'שלג אפשרי' : w.wet ? 'גשם אפשרי' : '',
      w.windy ? 'רוח חזקה' : '',
      w.coat ? 'מעיל חם' : w.layer ? 'שכבות' : '',
      w.warm ? 'לבוש קל' : '',
    ].filter(Boolean);
    block.append(
      title,
      dates,
      temps,
      node('span', conditions.join(' · '), 'trip-weather-detail'),
    );
    weatherList.append(block);
  }
  result.replaceChildren(head, trip, weatherList);
  if (seasonal)
    result.append(
      node(
        'p',
        'טווח עונתי מבוסס על חמש שנות עבר, ולא תחזית. מומלץ לחשב שוב סמוך ליציאה.',
        'trip-note',
      ),
    );
  if (fallback)
    result.append(
      node(
        'p',
        'לא התקבלה תחזית לכל הימים. השתמשנו בנתוני עבר במקום שבו היא לא הייתה זמינה.',
        'trip-note',
      ),
    );
  const source = node('a', 'Open-Meteo', 'trip-attribution');
  source.href = 'https://open-meteo.com/';
  source.target = '_blank';
  source.rel = 'noopener noreferrer';
  const attribution = node('p', undefined, 'trip-note');
  attribution.append('נתוני מזג אוויר: ', source);
  result.append(attribution);
  const title = node(
    'h2',
    'מה לארוז מהארון (' + packing.selected.length + ' פריטים)',
  );
  result.append(title);
  if (!packing.selected.length)
    result.append(node('p', 'אין פריטים מתאימים וזמינים בארון.', 'trip-note'));
  const grid = node('div', undefined, 'trip-items');
  for (const { item, role } of packing.selected) {
    const tile = node('div', undefined, 'trip-item');
    const link = node('a');
    link.href = mediaRoot + item.image;
    const img = node('img');
    img.src = link.href;
    img.alt = item.description || role;
    img.loading = 'lazy';
    link.append(img);
    tile.append(
      link,
      node('strong', role),
      node('span', item.description || item.id),
    );
    grid.append(tile);
  }
  result.append(grid);
  if (packing.missing.length) {
    result.append(node('h2', 'חוסרים שכדאי לבדוק לפני האריזה'));
    const list = node('ul', undefined, 'trip-missing');
    for (const gap of packing.missing) {
      const li = node('li');
      li.append(
        node('strong', gap.count + ' × ' + gap.label),
        node('span', gap.note),
      );
      list.append(li);
    }
    result.append(list);
  }
  result.append(
    node(
      'p',
      packing.laundryEvery
        ? 'הכמויות מניחות כביסה כל ' +
            packing.laundryEvery +
            ' ימים ולבישה חוזרת של שכבות ומכנסיים.'
        : 'הכמויות מניחות ללא כביסה, עם לבישה חוזרת של מכנסיים ושכבות.',
      'trip-note',
    ),
  );
  result.hidden = false;
  head.tabIndex = -1;
  head.focus({ preventScroll: true });
  result.scrollIntoView({ block: 'start', behavior: 'instant' });
}
start.min = israelDate();
start.max = addDays(start.min, limits.ahead);
start.value = start.min;
start.oninput = () => {
  invalidate();
  updateTotal();
};
laundry.onchange = invalidate;
add.onclick = () => {
  addStop();
  rows.at(-1).country.focus();
};
addStop();
form.addEventListener('submit', async (e) => {
  e.preventDefault();
  if (generation) return;
  invalidate();
  if (rows.reduce((sum, r) => sum + Number(r.days.value), 0) > limits.days)
    return say('אפשר לתכנן עד ' + limits.days + ' ימים בטיול אחד', true);
  const controller = new AbortController();
  generation = controller;
  generate.disabled = true;
  say('מאתר את היעדים…');
  try {
    // Each input change cancels the whole snapshot, including late search results.
    const unresolved = await Promise.all(
      rows.map((row) => row.resolve(controller.signal)),
    );
    if (generation !== controller) return;
    const field = unresolved.find(Boolean);
    if (field) {
      say();
      field.focus();
      return;
    }
    const itinerary = buildItinerary(
      start.value,
      rows.map((row) => ({ place: row.place, days: Number(row.days.value) })),
    );
    say('בודק מזג אוויר ופריטים זמינים בארון…');
    const weatherPromise = loadTripWeather(itinerary, {
      signal: controller.signal,
    });
    const catalogPromise = fetch(mediaRoot + 'wardrobe/catalog.json', {
      cache: 'no-store',
      signal: AbortSignal.any([controller.signal, AbortSignal.timeout(15000)]),
    })
      .then((r) => {
        if (!r.ok) throw Error('לא ניתן לקרוא את הארון');
        return r.json();
      })
      .catch(() => {
        throw Error('לא ניתן לקרוא את הארון. נסה שוב.');
      });
    const [visits, catalog] = await Promise.all([
      weatherPromise,
      catalogPromise,
    ]);
    if (generation !== controller) return;
    const packing = recommendPacking(visits, catalog, Number(laundry.value));
    say();
    render(visits, itinerary, packing);
  } catch (e) {
    if (generation !== controller) return;
    controller.abort();
    say(e.message || 'לא ניתן להכין מזוודה. נסה שוב.', true);
  } finally {
    if (generation === controller) {
      generation = null;
      generate.disabled = false;
    }
  }
});
