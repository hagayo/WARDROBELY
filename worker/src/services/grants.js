import { ticketLifetime } from '../config/limits.js';
import { matches } from '../shared/auth.js';
import { archiveKey } from '../domain/wardrobe.js';
import { ensureDocuments, readState } from '../repositories/state.js';
import { json, requireValid } from '../shared/http.js';
import { digest, localDate } from '../shared/values.js';

// The existing Make broker transports either a look batch or an item
// commitment in its "batch" field. Their signed namespaces never intersect.
const itemPattern = /^item-[0-9a-f]{64}$/;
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
  let batch = body.requestId;
  if (batch.startsWith('item-')) {
    requireValid(itemPattern.test(batch));
  } else {
    await ensureDocuments(env.WARDROBE_BUCKET);
    batch = await allocateBatch(env.WARDROBE_BUCKET, localDate(), batch);
  }
  const expires = Date.now() + ticketLifetime;
  return json(
    { batch, expires, token: await signTicket(batch + '.' + expires, secret) },
    201,
  );
}
async function permittedTicket(auth, secret, pattern) {
  if (
    !secret ||
    secret.length < 32 ||
    !auth?.startsWith('Bearer ') ||
    auth.length > 144
  )
    return null;
  const [batch, expires] = auth.slice(7).split('.');
  if (
    !pattern.test(batch) ||
    !/^\d{13}$/.test(expires) ||
    Number(expires) <= Date.now()
  )
    return null;
  return matches(auth, await signTicket(batch + '.' + expires, secret))
    ? { scope: batch, expires: Number(expires) }
    : null;
}

export { signTicket, itemPattern, allocateBatch, issueTicket, permittedTicket };
