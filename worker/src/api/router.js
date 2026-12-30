import { matches } from '../shared/auth.js';
import { batchAction } from './batches.js';
import { issueTicket, itemPattern, permittedTicket } from '../services/grants.js';
import { itemAction } from './items.js';
import { readPublic } from './public.js';
import { publicStyle } from './style.js';
import { telegramUpdate } from '../bot/router.js';
import { batchPattern } from '../domain/wardrobe.js';
import { publish } from '../bot/publish.js';
import { buyReview } from '../features/purchases/checkout.js';
import { botReady, bridgeReady } from '../integrations/telegram.js';
import { selectReview } from '../repositories/purchases.js';
import { ensureDocuments, initialDocuments } from '../repositories/state.js';
import { headers, json, requireValid } from '../shared/http.js';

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

export { route };
