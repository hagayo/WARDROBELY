/**
 * Wardrobely R2 API. Dashboard deployment: paste this module only.
 * Run "npm run dev" for local development on http://localhost:8787/.
 * Run "npm run deploy" to publish using Wrangler.
 * Set WARDROBE_ADMIN_TOKEN and LOOK_PUBLISH_TOKEN separately as secrets.
 */
const catalogKey = 'wardrobe/catalog.json',
  archiveKey = 'archive/index.json';
const categories = new Map(
  Object.entries({
    shirts: 'shirt',
    pants: 'pants',
    coats: 'coat',
    sweaters: 'sweater',
    shoes: 'shoes',
  }),
);
const headers = {
  'Access-Control-Allow-Origin': 'https://hagayo.github.io',
  'Access-Control-Allow-Methods': 'GET, POST, PATCH, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'Authorization, Content-Type',
  'X-Content-Type-Options': 'nosniff',
  'Cache-Control': 'no-store',
};
const json = (value, status = 200) => Response.json(value, { headers, status });
function requireValid(condition, status = 400, message = 'Invalid request') {
  if (!condition) throw json({ error: message }, status);
}
const shortText = (value) =>
  typeof value === 'string' && value.trim().length > 0 && value.length <= 240;
const digest = async (bytes) =>
  Array.from(
    new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)),
    (b) => b.toString(16).padStart(2, '0'),
  ).join('');
function matches(header, secret) {
  if (!secret || secret.length < 32) return false;
  const encode = (s) => new TextEncoder().encode(s);
  const a = encode(header || ''),
    b = encode('Bearer ' + secret);
  return a.length === b.length && crypto.subtle.timingSafeEqual(a, b);
}
async function readState(bucket, key) {
  const object = await bucket.get(key);
  requireValid(object, 503, 'Missing state');
  return { value: await object.json(), etag: object.etag };
}
async function saveState(bucket, key, state) {
  const saved = await bucket.put(key, JSON.stringify(state.value), {
    onlyIf: { etagMatches: state.etag },
    httpMetadata: { contentType: 'application/json' },
  });
  requireValid(saved, 409, 'State changed. Reload before retrying.');
}
async function jpeg(file) {
  requireValid(file instanceof File && file.type === 'image/jpeg', 415);
  requireValid(file.size > 10 && file.size <= 12 * 1024 * 1024, 413);
  const data = new Uint8Array(await file.arrayBuffer());
  requireValid(
    data[0] === 255 &&
      data[1] === 216 &&
      data[2] === 255 &&
      data.at(-2) === 255 &&
      data.at(-1) === 217,
    415,
  );
  return { data, hash: await digest(data) };
}
async function createImage(bucket, key, image) {
  const saved = await bucket.put(key, image.data, {
    onlyIf: { etagDoesNotMatch: '*' },
    customMetadata: { sha256: image.hash },
    httpMetadata: { contentType: 'image/jpeg' },
  });
  if (!saved)
    requireValid(
      (await bucket.head(key))?.customMetadata?.sha256 === image.hash,
      409,
      'Image conflict',
    );
}
async function itemAction(request, bucket, id) {
  const state = await readState(bucket, catalogKey);
  const { items } = state.value;
  if (!id) {
    const form = await request.formData();
    const kind = form.get('category'),
      category = kind === 'shorts' ? 'pants' : kind;
    requireValid(categories.has(category));
    const description = form.get('description') || kind;
    requireValid(shortText(description));
    const image = await jpeg(form.get('image'));
    const prefix = categories.get(category);
    const itemId = prefix + '-' + crypto.randomUUID();
    const key = 'wardrobe/' + category + '/' + itemId + '.jpg';
    await createImage(bucket, key, image);
    items.push({
      id: itemId,
      category,
      description,
      available: true,
      image: key,
      shorts: kind === 'shorts',
    });
    await saveState(bucket, catalogKey, state);
    return json({ id: itemId, catalog: state.value }, 201);
  }
  const item = items.find((x) => x.id === id);
  requireValid(item, 404);
  if (request.method === 'DELETE') {
    state.value.items = items.filter((x) => x !== item);
    await saveState(bucket, catalogKey, state);
    await bucket.delete(item.image);
    return json({ removed: id });
  }
  const patch = await request.json();
  requireValid(
    patch &&
      Object.keys(patch).length > 0 &&
      Object.keys(patch).every((k) =>
        k === 'available'
          ? typeof patch[k] === 'boolean'
          : k === 'description' && shortText(patch[k]),
      ),
  );
  Object.assign(item, patch);
  await saveState(bucket, catalogKey, state);
  return json(item);
}
const batchPattern = /^\d{4}-\d{2}-\d{2}-(?!00)\d{2}$/;
function validateBatch(batch) {
  requireValid(typeof batch === 'string' && batchPattern.test(batch));
  const date = batch.slice(0, 10);
  requireValid(new Date(date).toJSON()?.slice(0, 10) === date);
  return date;
}
const imageKey = (batch, n) => 'archive/' + batch + '/outfit-' + n + '.jpg';

function localDate() {
  return new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'Asia/Jerusalem',
  }).format(new Date());
}
// The broker keeps the permanent publisher secret. Each ticket is limited to one batch.
async function signTicket(payload, secret) {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const signature = await crypto.subtle.sign(
    'HMAC',
    key,
    encoder.encode('wardrobely/v1/' + payload),
  );
  return (
    payload + '.' + btoa(String.fromCharCode(...new Uint8Array(signature)))
  );
}
const initialDocuments = {
  'selections.json': [],
  'ratings.json': [],
  'preferences.json': {},
};
async function ensureDocuments(bucket) {
  await Promise.all(
    Object.entries(initialDocuments).map(async ([key, value]) => {
      if (!(await bucket.head(key)))
        await bucket.put(key, JSON.stringify(value), {
          onlyIf: { etagDoesNotMatch: '*' },
          httpMetadata: { contentType: 'application/json' },
        });
    }),
  );
}

// One conditional write per allocation. Reissuing a grant for the same
// request on the same Israel date reuses its number, including after a timeout.
async function allocateBatch(bucket, date, requestId) {
  requireValid(
    typeof requestId === 'string' && /^[a-zA-Z0-9:_-]{8,100}$/.test(requestId),
  );
  const fingerprint = await digest(new TextEncoder().encode(requestId));
  const key = 'internal/sequence/' + date + '.json';
  const prefix = date + '-';
  for (let attempt = 0; attempt < 8; attempt++) {
    const previous = await bucket.get(key);
    const ledger = previous ? await previous.json() : { last: 0, requests: {} };
    if (ledger.requests[fingerprint]) return ledger.requests[fingerprint];
    const archive = (await readState(bucket, archiveKey)).value;
    for (const entry of archive) {
      if (entry.batch.startsWith(prefix))
        ledger.last = Math.max(ledger.last, Number(entry.batch.slice(-2)));
    }
    let batch;
    do {
      requireValid(++ledger.last <= 99, 409, 'Daily batch limit reached');
      batch = prefix + String(ledger.last).padStart(2, '0');
    } while (await bucket.head('internal/' + batch + '.json'));
    ledger.requests[fingerprint] = batch;
    if (
      await bucket.put(key, JSON.stringify(ledger), {
        onlyIf: previous
          ? { etagMatches: previous.etag }
          : { etagDoesNotMatch: '*' },
      })
    )
      return batch;
  }
  throw json({ error: 'Allocation busy. Retry with the same requestId.' }, 409);
}
async function issueTicket(request, env) {
  const body = await request.json();
  requireValid(
    body &&
      Object.keys(body).length === 1 &&
      typeof body.requestId === 'string',
  );
  const secret = env.LOOK_PUBLISH_TOKEN;
  requireValid(secret?.length >= 32, 503, 'Publisher disabled');
  await ensureDocuments(env.WARDROBE_BUCKET);
  const batch = await allocateBatch(
    env.WARDROBE_BUCKET,
    localDate(),
    body.requestId,
  );
  const expires = Date.now() + 600000;
  return json(
    { batch, expires, token: await signTicket(batch + '.' + expires, secret) },
    201,
  );
}
async function permittedBatch(auth, secret) {
  if (
    !secret ||
    secret.length < 32 ||
    !auth?.startsWith('Bearer ') ||
    auth.length > 128
  )
    return null;
  const [batch, expires] = auth.slice(7).split('.');
  if (
    !batchPattern.test(batch) ||
    !/^\d{13}$/.test(expires) ||
    Number(expires) <= Date.now()
  )
    return null;
  return matches(auth, await signTicket(batch + '.' + expires, secret))
    ? batch
    : null;
}
async function publish(request, bucket, allowedBatch) {
  const form = await request.formData();
  const batch = allowedBatch ?? form.get('batch');
  const date = validateBatch(batch);
  // Explicit admin numbers are reserved for historical imports.
  requireValid(
    allowedBatch
      ? !form.has('batch') || form.get('batch') === batch
      : date < localDate(),
    403,
  );
  const labels = form.getAll('label'),
    files = form.getAll('image');
  requireValid(
    files.length >= 1 &&
      files.length <= 3 &&
      files.length === labels.length &&
      labels.every(shortText),
  );
  const state = await readState(bucket, archiveKey);
  const images = await Promise.all(files.map(jpeg));
  const hashes = images.map((x) => x.hash);
  requireValid(new Set(hashes).size === files.length);
  const entry = {
    date,
    batch,
    format: 'jpg',
    outfits: files.map((_, i) => i + 1),
    labels,
    hashes,
  };
  const existing = state.value.find((x) => x.batch === batch);
  if (existing) {
    requireValid(
      JSON.stringify(existing) === JSON.stringify(entry),
      409,
      'Batch already used',
    );
    return json(existing);
  }
  // Reserve the entire batch before any uploads. Only an identical retry may resume it.
  const reservation = 'internal/' + batch + '.json';
  const signature = await digest(
    new TextEncoder().encode(JSON.stringify(entry)),
  );
  const claimed = await bucket.put(reservation, signature, {
    onlyIf: { etagDoesNotMatch: '*' },
  });
  if (!claimed)
    requireValid(
      (await (await bucket.get(reservation))?.text()) === signature,
      409,
      'Batch reserved',
    );
  for (const [i, image] of images.entries())
    await createImage(bucket, imageKey(batch, i + 1), image);
  state.value.push(entry);
  state.value.sort((a, b) => b.batch.localeCompare(a.batch));
  // One conditional write makes all images visible. today.json reads the same state.
  await saveState(bucket, archiveKey, state);
  return json(entry, 201);
}
async function batchAction(request, bucket, batch) {
  validateBatch(batch);
  const state = await readState(bucket, archiveKey);
  const entry = state.value.find((x) => x.batch === batch);
  requireValid(entry, 404);
  if (request.method === 'PATCH') {
    const { labels } = await request.json();
    requireValid(
      Array.isArray(labels) &&
        labels.length === entry.outfits.length &&
        labels.every(shortText),
    );
    entry.labels = labels;
    await saveState(bucket, archiveKey, state);
    return json(entry);
  }
  const reservation = 'internal/' + batch + '.json';
  // Legacy batches predate reservations. Keep a tombstone so IDs are never reused.
  await bucket.put(reservation, 'deleted', {
    onlyIf: { etagDoesNotMatch: '*' },
  });
  state.value = state.value.filter((x) => x !== entry);
  await saveState(bucket, archiveKey, state);
  await bucket.put(reservation, 'deleted');
  await bucket.delete(entry.outfits.map((n) => imageKey(batch, n)));
  return json({ removed: batch });
}
async function readPublic(bucket, key, env) {
  if (key === 'health') {
    const ready =
      (await bucket.head(catalogKey)) && (await bucket.head(archiveKey));
    return json(
      {
        status: ready ? 'ready' : 'missing',
        version: 'wardrobely-3',
        adminConfigured:
          (env.WARDROBE_ADMIN_TOKEN?.length ?? 0) >= 32 &&
          env.WARDROBE_ADMIN_TOKEN !== env.LOOK_PUBLISH_TOKEN,
        publisherConfigured:
          (env.LOOK_PUBLISH_TOKEN?.length ?? 0) >= 32 &&
          env.WARDROBE_ADMIN_TOKEN !== env.LOOK_PUBLISH_TOKEN,
      },
      ready ? 200 : 503,
    );
  }
  if (Object.hasOwn(initialDocuments, key))
    return json((await readState(bucket, key)).value);
  if (key === 'today.json')
    return json((await readState(bucket, archiveKey)).value[0] ?? null);
  if (key.startsWith('archive/') && key !== archiveKey) {
    const [, batch] = key.split('/');
    const entry = (await readState(bucket, archiveKey)).value.find(
      (x) => x.batch === batch,
    );
    requireValid(
      entry?.outfits.some((n) => key === imageKey(batch, n)),
      404,
    );
  } else if (key.startsWith('wardrobe/') && key !== catalogKey) {
    const catalog = (await readState(bucket, catalogKey)).value;
    requireValid(
      catalog.items.some((x) => x.image === key),
      404,
    );
  } else
    requireValid(
      [catalogKey, archiveKey, 'profile/full-body.jpg'].includes(key),
      404,
    );
  const object = await bucket.get(key);
  requireValid(object, 404);
  return new Response(object.body, {
    headers: {
      ...headers,
      'Content-Type': key.endsWith('.jpg') ? 'image/jpeg' : 'application/json',
      ETag: object.httpEtag,
    },
  });
}
async function route(request, env) {
  const bucket = env.WARDROBE_BUCKET,
    key = new URL(request.url).pathname.slice(1);
  const method = request.method;
  if (method === 'OPTIONS') return new Response(null, { status: 204, headers });
  if (method === 'GET') return readPublic(bucket, key, env);
  const auth = request.headers.get('Authorization');
  requireValid(
    !env.WARDROBE_ADMIN_TOKEN ||
      env.WARDROBE_ADMIN_TOKEN !== env.LOOK_PUBLISH_TOKEN,
    503,
    'Use distinct secrets',
  );
  const admin = matches(auth, env.WARDROBE_ADMIN_TOKEN);
  const publishing = key === 'api/looks' && method === 'POST';
  const granting = key === 'api/grants' && method === 'POST';
  const publisher = granting && matches(auth, env.LOOK_PUBLISH_TOKEN);
  const ticket =
    publishing && !admin
      ? await permittedBatch(auth, env.LOOK_PUBLISH_TOKEN)
      : null;
  requireValid(admin || publisher || ticket, 401, 'Unauthorized');
  if (method === 'POST' && key === 'api/initialize') {
    requireValid(admin, 403);
    await ensureDocuments(bucket);
    return json({ ready: Object.keys(initialDocuments) });
  }
  if (method === 'POST' || method === 'PATCH') {
    const size = Number(request.headers.get('Content-Length'));
    requireValid(
      size > 0 &&
        size <=
          (method === 'PATCH' || granting
            ? 4096
            : (publishing ? 37 : 13) * 1024 * 1024),
      413,
    );
  }
  if (granting) return issueTicket(request, env);
  if (publishing) return publish(request, bucket, ticket);
  if (method === 'POST' && key === 'api/items')
    return itemAction(request, bucket);
  const match = /^api\/(items|looks)\/([a-z0-9-]+)$/.exec(key);
  requireValid(match && ['PATCH', 'DELETE'].includes(method), 405);
  return match[1] === 'items'
    ? itemAction(request, bucket, match[2])
    : batchAction(request, bucket, match[2]);
}
export default {
  async fetch(request, env) {
    try {
      return await route(request, env);
    } catch (error) {
      if (error instanceof Response) return error;
      if (error instanceof SyntaxError || error instanceof TypeError)
        return json({ error: 'Invalid data' }, 400);
      return json({ error: 'Storage operation failed' }, 503);
    }
  },
};
