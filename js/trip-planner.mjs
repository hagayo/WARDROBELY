// Pure civil-date, weather and packing logic for the personal trip planner.
export const limits = Object.freeze({ stops: 12, days: 90, ahead: 730 });
const DAY = 86400000;
const FORECAST = 'https://api.open-meteo.com/v1/forecast';
const ARCHIVE = 'https://archive-api.open-meteo.com/v1/archive';
const GEO = 'https://geocoding-api.open-meteo.com/v1/search';
const fields = ['temperature_2m_min', 'temperature_2m_max',
  'apparent_temperature_min', 'apparent_temperature_max',
  'precipitation_sum', 'wind_speed_10m_max', 'snowfall_sum'];
export const israelDate = (now = new Date()) =>
  new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Jerusalem' }).format(now);

export function civilDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const time = Date.parse(value + 'T00:00:00Z');
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value
    ? time : null;
}
export function addDays(date, days) {
  const time = civilDate(date);
  if (time === null || !Number.isInteger(days)) throw Error('תאריך לא תקין');
  return new Date(time + days * DAY).toISOString().slice(0, 10);
}

function validPlace(place) {
  return place && typeof place.name === 'string' && place.name.trim() &&
    /^[A-Z]{2}$/.test(place.countryCode) && typeof place.country === 'string' &&
    Number.isFinite(place.latitude) && Math.abs(place.latitude) <= 90 &&
    Number.isFinite(place.longitude) && Math.abs(place.longitude) <= 180;
}
export function buildItinerary(start, stops, today = israelDate()) {
  if (civilDate(start) === null || start < today || start > addDays(today, limits.ahead))
    throw Error('בחר תאריך יציאה מהיום ועד שנתיים קדימה');
  if (!Array.isArray(stops) || !stops.length || stops.length > limits.stops)
    throw Error('בחר בין יעד אחד ל־' + limits.stops + ' יעדים');
  let cursor = start, total = 0;
  const visits = stops.map((stop, i) => {
    if (!validPlace(stop.place)) throw Error('יש לבחור עיר וארץ ליעד ' + (i + 1));
    const days = stop.days;
    if (!Number.isInteger(days) || days < 1 || days > limits.days)
      throw Error('מספר ימי השהייה ביעד ' + (i + 1) + ' חייב להיות מספר שלם וחיובי');
    total += days;
    if (total > limits.days) throw Error('אורך הטיול המרבי הוא ' + limits.days + ' ימים');
    const dates = Array.from({ length: days }, (_, j) => addDays(cursor, j));
    const visit = { place: stop.place, start: cursor, end: dates.at(-1), days, dates };
    cursor = addDays(cursor, days);
    return visit;
  });
  return { start, end: visits.at(-1).end, total, visits };
}

async function getJson(url, fetcher, signal) {
  const timeout = AbortSignal.timeout(18000);
  const response = await fetcher(url, {
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    credentials: 'omit', referrerPolicy: 'no-referrer',
  });
  if (!response.ok) throw Error('HTTP ' + response.status);
  const data = await response.json();
  if (data?.error) throw Error('Weather service error');
  return data;
}
function url(base, params) {
  return base + '?' + new URLSearchParams(params);
}
export async function findCities(name, countryCode, { fetcher = fetch, signal } = {}) {
  const term = name.trim();
  if (term.length < 2 || term.length > 100 || !/^[A-Z]{2}$/.test(countryCode))
    throw Error('בחר ארץ והקלד לפחות שני תווים בשם העיר');
  const result = await getJson(url(GEO, {
    name: term, countryCode, language: 'he', count: 15, format: 'json',
  }), fetcher, signal);
  const seen = new Set();
  return (Array.isArray(result.results) ? result.results : [])
    .map((p) => ({
      id: p.id, name: p.name, countryCode: p.country_code, country: p.country || countryCode,
      region: [p.admin1, p.admin2].filter(Boolean).join(', '),
      latitude: p.latitude, longitude: p.longitude,
    }))
    .filter((p) => {
      if (!validPlace(p) || p.countryCode !== countryCode || seen.has(p.id)) return false;
      seen.add(p.id);
      return true;
    });
}
export const placeLabel = (place) =>
  [place.name, place.region, place.country].filter(Boolean).join(', ');
const placeKey = (place) => place.latitude + ',' + place.longitude;
function dailyRows(response) {
  const daily = response?.daily;
  if (!Array.isArray(daily?.time)) return [];
  return daily.time.flatMap((date, i) => {
    const values = fields.map((key) => daily[key]?.[i]);
    if (civilDate(date) === null || !values.every(Number.isFinite)) return [];
    const [min,max,feelsMin,feelsMax,rain,wind,snow] = values;
    if (min > max || feelsMin > feelsMax || rain < 0 || wind < 0 || snow < 0) return [];
    return [{ date,min,max,feelsMin,feelsMax,rain,wind,snow }];
  });
}
function forecastRow(row) {
  return { ...row, source:'forecast', wet: row.rain >= 1, snowy: row.snow >= .5 };
}
const seasonalDay = date => (Date.parse('2000-' + date.slice(5) + 'T00:00:00Z') -
  Date.parse('2000-01-01T00:00:00Z')) / DAY;
const percentile = (values, p) => {
  const sorted = [...values].sort((a,b) => a-b);
  const k = (sorted.length-1)*p, lower = Math.floor(k), upper = Math.ceil(k);
  return sorted[lower] + (sorted[upper]-sorted[lower])*(k-lower);
};
export function seasonalEstimate(date, history) {
  const day = seasonalDay(date);
  const samples = history.filter(row => {
    const d = Math.abs(seasonalDay(row.date)-day);
    return Math.min(d,366-d) <= 3;
  });
  if (samples.length < 15) return null;
  const value = (key,p) => percentile(samples.map(x=>x[key]),p);
  const fraction = predicate => samples.filter(predicate).length / samples.length;
  const rainFrequency = fraction(x => x.rain >= 1);
  const snowFrequency = fraction(x => x.snow >= .5);
  return {date,source:'seasonal',samples:samples.length,
    min:value('min',.1),max:value('max',.9),
    feelsMin:value('feelsMin',.1),feelsMax:value('feelsMax',.9),
    wind:value('wind',.9), wet:rainFrequency >= .25, snowy:snowFrequency >= .25,
    rainFrequency,snowFrequency };
}
async function weatherForPlace(place, dates, today, fetcher, signal) {
  const params = { latitude:place.latitude, longitude:place.longitude,
    daily:fields.join(','), timezone:'auto', temperature_unit:'celsius',
    wind_speed_unit:'kmh', precipitation_unit:'mm' };
  let forecast = [];
  let forecastFailed = false;
  // Don't query forecasts for trips wholly beyond the possible horizon.
  if (dates.some(date => date <= addDays(today, 16))) {
    try {
      forecast = dailyRows(await getJson(url(FORECAST,{...params,forecast_days:16,past_days:1}),fetcher,signal));
    } catch (e) {
      if (signal?.aborted) throw e;
      forecastFailed = true;
    }
  }
  const byDate = new Map(forecast.map(row=>[row.date,forecastRow(row)]));
  const missing = dates.filter(date=>!byDate.has(date));
  if (missing.length) {
    // Five complete historical years, daily ERA5 reanalysis, not a forecast.
    const year = Number(today.slice(0,4));
    let history;
    try {
      history = dailyRows(await getJson(url(ARCHIVE,{...params,models:'era5',
        start_date:(year-5)+'-01-01',end_date:(year-1)+'-12-31'}),fetcher,signal));
    } catch (e) {
      if (signal?.aborted) throw e;
      throw Error('לא ניתן לקבל נתוני מזג אוויר עבור ' + placeLabel(place) + ' (' + missing[0] + ')');
    }
    for (const date of missing) {
      const estimate = seasonalEstimate(date,history);
      if (!estimate) throw Error('חסרים נתוני מזג אוויר ליעד ' + placeLabel(place) + ' (' + date + ')');
      byDate.set(date,{ ...estimate, forecastFailed });
    }
  }
  return byDate;
}

export async function loadTripWeather(itinerary, {
  fetcher = fetch, signal, today = israelDate()
} = {}) {
  const unique = new Map();
  for (const visit of itinerary.visits) {
    const key = placeKey(visit.place);
    if (!unique.has(key)) unique.set(key,{place:visit.place,dates:new Set()});
    visit.dates.forEach(date=>unique.get(key).dates.add(date));
  }
  const queue = [...unique.entries()], result = new Map();
  let next = 0;
  // Bound external concurrency, including itineraries that return to a city.
  await Promise.all(Array.from({length:Math.min(3,queue.length)},async()=>{
    while (next < queue.length) {
      if (signal?.aborted) throw signal.reason;
      const [key,entry] = queue[next++];
      result.set(key,await weatherForPlace(entry.place,[...entry.dates],today,fetcher,signal));
    }
  }));
  return itinerary.visits.map(visit=>({...visit,
    weather:visit.dates.map(date=>result.get(placeKey(visit.place)).get(date)) }));
}

export function weatherNeeds(day) {
  return { shorts: day.max >= 26 && day.feelsMin >= 18 && !day.snowy,
    layer: day.feelsMin < 16 || day.feelsMax < 19,
    coat: day.feelsMin < 8 || day.feelsMax < 12 || day.snowy,
    wet: day.wet || day.snowy, windy: day.wind >= 35,
    severe: day.feelsMin <= 0 || day.snowy, snowy:day.snowy,
    hot:day.max >= 29 };
}
export function summarizeVisit(visit) {
  const days = visit.weather;
  const sources = new Set(days.map(d=>d.source));
  const dayNeeds = days.map(weatherNeeds);
  const any = key => dayNeeds.some(n=>n[key]);
  return { min:Math.floor(Math.min(...days.map(d=>d.min))),
    max:Math.ceil(Math.max(...days.map(d=>d.max))),
    feelsMin:Math.floor(Math.min(...days.map(d=>d.feelsMin))),
    feelsMax:Math.ceil(Math.max(...days.map(d=>d.feelsMax))),
    source:sources.size>1?'mixed':[...sources][0],
    forecastFailed:days.some(d=>d.forecastFailed),
    wet:any('wet'),windy:any('windy'),snowy:any('snowy'),layer:any('layer'),coat:any('coat'),
    warm:any('shorts'),severe:any('severe') };
}
const textOf = item => [item.description,item.sourceFilename].filter(Boolean).join(' ').toLowerCase();
const match = (item, pattern) => pattern.test(textOf(item));
const waterproof = item => match(item, /waterproof|gore[ -]?tex|אטום למים|עמיד למים/) &&
  !match(item,/not waterproof|non[ -]?waterproof|לא עמיד למים/);
const insulated = item => match(item,/fur|fleece|down|puffer|insulated|thermal|פרווה|פוך|מבודד|תרמי/);
const windproof = item => waterproof(item) || match(item,/windbreaker|windproof|מעיל רוח/);
const boots = item => match(item,/boot|hiking|מגף|מגפיים|טיולים/);
const breathable = item => match(item,/mesh|breathable|רשת|נושמ/);
const neutral = item => match(item,/black|gray|grey|navy|white|stone|beige|taupe|denim|שחור|אפור|לבן|בז|ג'ינס|כחול כהה/) ? 2 : 0;
const isShort = item => item.category === 'shorts' || item.shorts === true ||
  (item.shorts !== false && match(item,/\bshorts\b|מכנסיים קצרים/));
const category = item=>item.category==='pants' || item.category==='shorts' ?
  (isShort(item)?'shorts':'pants'):item.category;
export function availableGarments(catalog) {
  if (!Array.isArray(catalog?.items)) throw Error('קטלוג הארון אינו תקין');
  const seen=new Set();
  return catalog.items.filter(item=>{
    const valid = item?.available === true && typeof item.id==='string' &&
      /^[a-zA-Z0-9_-]{1,100}$/.test(item.id) &&
      /^wardrobe\/[a-z]+\/[a-zA-Z0-9_-]+\.(?:jpg|jpeg|webp|png)$/.test(item.image) &&
      ['shirts','sweaters','pants','shorts','coats','shoes','accessories'].includes(item.category) &&
      !seen.has(item.id);
    if(valid) seen.add(item.id);
    return valid;
  });
}
export function recommendPacking(visits, catalog, laundryEvery=0) {
  const items=availableGarments(catalog);
  const needs=visits.flatMap(v=>v.weather.map(weatherNeeds));
  const total=needs.length;
  if (!total || total>limits.days || !Number.isInteger(laundryEvery) || laundryEvery<0 || laundryEvery>limits.days)
    throw Error('נתוני הטיול אינם תקינים');
  const block=laundryEvery || total;
  const peak = predicate => {
    let max=0;
    for(let i=0;i<total;i+=block)
      max=Math.max(max,needs.slice(i,i+block).filter(predicate).length);
    return max;
  };
  const any=predicate=>needs.some(predicate);
  const cold=any(n=>n.coat), wet=any(n=>n.wet), windy=any(n=>n.windy),
    snow=any(n=>n.snowy), severe=any(n=>n.severe), warm=any(n=>n.shorts);
  const selected=[], missing=[], used=new Set();
  const gap=(label,count,note)=>{if(count>0) missing.push({label,count,note});};
  // Stable ordering with metadata-derived preferences. Every physical item is unique.
  const pick=(label,count,filter,score=neutral,note='אין מספיק פריטים מתאימים וזמינים בארון')=>{
    if(!count)return [];
    const candidates=items.filter(i=>!used.has(i.id)&&filter(i))
      .sort((a,b)=>score(b)-score(a)||a.id.localeCompare(b.id));
    const chosen=candidates.slice(0,count);
    for(const item of chosen){used.add(item.id);selected.push({item,role:label});}
    gap(label,count-chosen.length,note);
    return chosen;
  };
  const clean=peak(()=>true);
  pick('חולצות',clean,i=>category(i)==='shirts');
  const pants=Math.ceil(peak(n=>!n.shorts)/3);
  const shorts=Math.ceil(peak(n=>n.shorts)/3);
  pick('מכנסיים ארוכים',pants,i=>category(i)==='pants');
  pick('מכנסיים קצרים',shorts,i=>category(i)==='shorts');
  if(!pants && total>=3) {
    // Optional travel or cool-evening reserve; not a missing requirement.
    const reserve=items.filter(i=>!used.has(i.id)&&category(i)==='pants').sort((a,b)=>neutral(b)-neutral(a)||a.id.localeCompare(b.id))[0];
    if(reserve){used.add(reserve.id);selected.push({item:reserve,role:'מכנסיים ארוכים למעבר / ערב'});}
  }
  pick('סוודרים / שכבות חמות',Math.ceil(peak(n=>n.layer)/3),i=>category(i)==='sweaters');
  if(cold){
    const coat=pick('מעיל חם',1,i=>category(i)==='coats'&&insulated(i),i=>neutral(i)+(waterproof(i)?4:0));
    if(!coat.length && items.some(i=>category(i)==='coats'&&!windproof(i))) {
      const fallback=items.filter(i=>category(i)==='coats'&&!windproof(i)&&!used.has(i.id))
        .sort((a,b)=>neutral(b)-neutral(a)||a.id.localeCompare(b.id))[0];
      if(fallback){used.add(fallback.id);selected.push({item:fallback,role:'מעיל - רמת בידוד לא ידועה'});}
    }
  }
  if(wet){
    if(!selected.some(x=>category(x.item)==='coats'&&waterproof(x.item))) {
      pick('מעיל גשם מאומת',1,i=>category(i)==='coats'&&waterproof(i),neutral,'אין מידע שמאשר אטימות למים');
    }
  }
  if(windy && !selected.some(x=>category(x.item)==='coats'&&windproof(x.item))) {
    // If a rain shell is already missing, it should cover both needs rather
    // than asking the user to buy/pack two independent missing layers.
    const windAvailable=items.some(i=>!used.has(i.id)&&category(i)==='coats'&&windproof(i));
    if(windAvailable||!wet) pick('שכבת הגנה מרוח',1,i=>category(i)==='coats'&&windproof(i),neutral,
      'לא זוהתה שכבה מתאימה לרוח');
    else {
      const rainGap=missing.find(x=>x.label==='מעיל גשם מאומת');
      if(rainGap) rainGap.note='לא זוהתה שכבה אטומה למים שמתאימה גם לרוח';
    }
  }
  const weatherFootwear = cold || wet || snow;
  const first=pick('נעליים להליכה',1,i=>category(i)==='shoes',i=>
    neutral(i)+(weatherFootwear?(boots(i)?8:0)+(waterproof(i)?12:0):(breathable(i)?7:0)));
  if((total>=5 || (weatherFootwear&&warm)) && first.length)
    pick('זוג נעליים נוסף',1,i=>category(i)==='shoes',i=>neutral(i)+(breathable(i)?5:0));
  if(wet && !snow && !selected.some(x=>category(x.item)==='shoes'&&waterproof(x.item)))
    gap('נעליים אטומות למים',1,'לא אומתה אטימות למים בנעליים שבארון');
  if(snow && !selected.some(x=>category(x.item)==='shoes'&&boots(x.item)&&insulated(x.item)&&waterproof(x.item)))
    gap('נעליים מתאימות לשלג',1,'לא זוהו נעליים עם בידוד ואטימות מתאימים');
  const accessory=(label,count,pattern,note)=>pick(label,count,i=>category(i)==='accessories'&&match(i,pattern),neutral,note);
  accessory('גרביים',clean,/\bsocks\b|גרביים|גרב/,'הפריטים אינם מזוהים בקטלוג; בדוק לפני האריזה');
  accessory('תחתונים',clean,/underwear|boxer|briefs|תחתונים|בוקסר/,'הפריטים אינם מזוהים בקטלוג; בדוק לפני האריזה');
  // A portable umbrella is useful on rainy days without strong wind.
  if(any(n=>n.wet&&!n.windy&&!n.snowy) && !selected.some(x=>category(x.item)==='coats'&&waterproof(x.item)))
    accessory('מטרייה',1,/umbrella|מטריי|מטריה/,'לא זוהתה מטרייה בקטלוג');
  if(severe) {
    accessory('כובע חם',1,/beanie|wool hat|כובע (?:צמר|חם|גרב)/,'לא זוהה כובע חם');
    accessory('כפפות',1,/gloves|כפפות/,'לא זוהו כפפות');
    accessory('צעיף',1,/scarf|צעיף/,'לא זוהה צעיף');
    const thermal=i=>match(i,/thermal base|base layer|ביגוד תרמי|שכבת בסיס תרמית/);
    const thermalCount=Math.ceil(peak(n=>n.severe)/3);
    pick('שכבות בסיס תרמיות',Math.max(0,thermalCount-selected.filter(x=>thermal(x.item)).length),thermal,neutral,'לא זוהה מספיק ביגוד תרמי מתאים; בדוק התאמה לתנאים');
  }
  if(any(n=>n.hot)) accessory('כובע שמש',1,/sun hat|cap\b|כובע (?:שמש|מצחייה)/,'לא זוהה כובע שמש');
  return {selected,missing,total,laundryEvery,clean};
}
