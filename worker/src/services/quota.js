import { monthlyRequestLimit } from '../config/limits.js';
import { digest } from '../shared/values.js';

// The limit counts requests, including attempted generations with an unknown
// billing outcome. A forwarded duplicate must never start another API call.
async function claimPaid(bucket, update, date) {
  return claimBatch(bucket, [update], date);
}
// Reserve all selected calls in one conditional write, or none.
async function claimBatch(bucket, updates, date) {
  const key = 'internal/telegram-paid.json',
    month = date.slice(0, 7);
  const ids = await Promise.all(
    updates.map((update) =>
      digest(new TextEncoder().encode('telegram:' + update)),
    ),
  );
  for (let i = 0; i < 6; i++) {
    const old = await bucket.get(key);
    const used = old ? await old.json() : {};
    if (ids.some((id) => used[id])) return 'duplicate';
    if (
      Object.values(used).filter((x) => x === month).length + ids.length >
      monthlyRequestLimit
    )
      return 'limit';
    for (const id of ids) used[id] = month;
    if (
      await bucket.put(key, JSON.stringify(used), {
        onlyIf: old ? { etagMatches: old.etag } : { etagDoesNotMatch: '*' },
      })
    )
      return 'ok';
  }
  throw Error('Busy');
}

export { claimPaid, claimBatch };
