import { publicReviews, selectReview, buyReview } from './purchases.js';
import {
  catalogKey,
  headers,
  json,
  requireValid,
  matches,
  readState,
  batchPattern,
  imageKey,
  initialDocuments,
  ensureDocuments,
  archiveKey,
} from './core.js';
import { itemAction } from './catalog.js';
import { itemPattern, issueTicket, permittedTicket } from './grants.js';
import { publish, batchAction } from './archive.js';
import { libraryLimit, readLibrary } from './inspirations.js';
import { botReady, bridgeReady } from './telegram.js';
import { telegramUpdate } from './bot.js';
import { publicStyle } from './style-store.js';
import { monthlyRequestLimit } from './quota.js';

async function readPublic(bucket, key, env) {
  if (key === 'health') {
    const ready =
      (await bucket.head(catalogKey)) && (await bucket.head(archiveKey));
    return json(
      {
        status: ready ? 'ready' : 'missing',
        version: 'wardrobely-6.6.10',
        backgroundRemovalConfigured:
          typeof env.WARDROBE_IMAGES?.input === 'function',
        itemGrants: 'item-v1',
        monthlyRequestLimit,
        telegramConfigured: botReady(env),
        makeConfigured: bridgeReady(env),
        onDemandConfigured: !!env.OPENAI_API_KEY,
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
  if (key.startsWith('purchases/')) return publicReviews(bucket, key);
  const library =
    /^inspirations\/(originals|tryons)\/(index\.json|[a-zA-Z0-9_-]+\.jpg)$/.exec(
      key,
    );
  if (library) {
    const { rows } = await readLibrary(bucket, library[1]);
    const visible = rows.slice(0, libraryLimit);
    if (library[2] === 'index.json') return json(visible);
    requireValid(
      visible.some((row) => row.image === key),
      404,
    );
  } else if (key.startsWith('archive/') && key !== archiveKey) {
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
  const auth = request.headers.get('Authorization');
  if (method === 'GET' && (key === 'api/style' || key === 'api/style/photo'))
    return publicStyle(bucket, key === 'api/style/photo', new URL(request.url).searchParams.get('version'));
  if (method === 'GET') return readPublic(bucket, key, env);
  requireValid(
    !env.WARDROBE_ADMIN_TOKEN ||
      env.WARDROBE_ADMIN_TOKEN !== env.LOOK_PUBLISH_TOKEN,
    503,
    'Use distinct secrets',
  );
  if (method === 'POST' && key === 'api/telegram') {
    requireValid(
      bridgeReady(env) && matches(auth, env.TELEGRAM_MAKE_TOKEN),
      401,
    );
    requireValid(botReady(env), 503, 'Telegram disabled');
    requireValid(
      request.headers.get('Content-Type')?.split(';')[0] ===
        'application/x-www-form-urlencoded',
      415,
    );
    const size = Number(request.headers.get('Content-Length'));
    requireValid(size > 0 && size <= 65536, 413);
    return telegramUpdate(
      env,
      Object.fromEntries(new URLSearchParams(await request.text())),
    );
  }
  const buy = /^api\/purchases\/([a-f0-9]{24})\/buy$/.exec(key);
  if (method === 'POST' && buy) {
    requireValid(
      await permittedTicket(auth, env.LOOK_PUBLISH_TOKEN, /^reviews$/),
      401,
    );
    const size = Number(request.headers.get('Content-Length'));
    requireValid(size > 0 && size <= 80, 413);
    const data = await request.json();
    requireValid(
      data &&
        typeof data === 'object' &&
        !Array.isArray(data) &&
        Object.keys(data).every(
          (k) => k === 'category' && typeof data.category === 'string',
        ),
    );
    const { id, itemId, purchasedAt } = await buyReview(
      env,
      buy[1],
      data.category,
    );
    return json({ id, itemId, purchasedAt });
  }
  const heart = /^api\/purchases\/([a-f0-9]{24})\/like$/.exec(key);
  if (method === 'PATCH' && heart) {
    requireValid(
      await permittedTicket(
        auth,
        env.LOOK_PUBLISH_TOKEN,
        /^(?:hearts|reviews)$/,
      ),
      401,
    );
    const length = Number(request.headers.get('Content-Length'));
    requireValid(length > 0 && length <= 80, 413);
    const data = await request.json();
    requireValid(
      data && Object.keys(data).length === 1 && typeof data.liked === 'boolean',
    );
    const { id, liked } = await selectReview(bucket, heart[1], data.liked);
    return json({ id, liked });
  }
  const admin = matches(auth, env.WARDROBE_ADMIN_TOKEN);
  const publishing = key === 'api/looks' && method === 'POST';
  const granting = key === 'api/grants' && method === 'POST';
  const publisher = granting && matches(auth, env.LOOK_PUBLISH_TOKEN);
  const adding = key === 'api/items' && method === 'POST';
  const ticket =
    (publishing || adding) && !admin
      ? await permittedTicket(
          auth,
          env.LOOK_PUBLISH_TOKEN,
          adding ? itemPattern : batchPattern,
        )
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
  if (publishing) return publish(await request.formData(), env, ticket?.scope);
  if (adding)
    return itemAction(request, bucket, undefined, ticket, env.WARDROBE_IMAGES);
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
