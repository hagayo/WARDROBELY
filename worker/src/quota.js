import { digest } from './core.js';

const monthlyRequestLimit = 30;
// The limit counts requests, including attempted generations with an unknown
// billing outcome. A forwarded duplicate must never start another API call.
async function claimPaid(bucket, update, date) {
  const key = 'internal/telegram-paid.json',
    month = date.slice(0, 7);
  const id = await digest(new TextEncoder().encode('telegram:' + update));
  for (let i = 0; i < 6; i++) {
    const old = await bucket.get(key);
    const used = old ? await old.json() : {};
    if (used[id]) return 'duplicate';
    if (
      Object.values(used).filter((x) => x === month).length >=
      monthlyRequestLimit
    )
      return 'limit';
    used[id] = month;
    if (
      await bucket.put(key, JSON.stringify(used), {
        onlyIf: old ? { etagMatches: old.etag } : { etagDoesNotMatch: '*' },
      })
    )
      return 'ok';
  }
  throw Error('Busy');
}

export { monthlyRequestLimit, claimPaid };
