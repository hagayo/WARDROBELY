import { libraryLimit, monthlyRequestLimit } from '../config/limits.js';
import { publicReviews } from './reviews.js';
import { archiveKey, catalogKey, imageKey } from '../domain/wardrobe.js';
import { botReady, bridgeReady } from '../integrations/telegram.js';
import { readLibrary } from '../repositories/inspirations.js';
import { initialDocuments, readState } from '../repositories/state.js';
import { headers, json, requireValid } from '../shared/http.js';

async function readPublic(bucket, key, env) {
  if (key === 'health') {
    const ready =
      (await bucket.head(catalogKey)) && (await bucket.head(archiveKey));
    return json(
      {
        status: ready ? 'ready' : 'missing',
        version: 'wardrobely-6.7.0',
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

export { readPublic };
