import { updateLedger } from '../repositories/state.js';
import { monthlyRequestLimit } from '../config/limits.js';
import { hashText } from '../shared/values.js';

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
      hashText('telegram:' + update),
    ),
  );
  return updateLedger(bucket, key, (used = {}) => {
    if (ids.some(id => used[id])) return { result: 'duplicate' };
    const count = Object.values(used).filter(x => x === month).length;
    if (count + ids.length > monthlyRequestLimit) return { result: 'limit' };
    for (const id of ids) used[id] = month;
    return { value: used, result: 'ok' };
  });
}

export { claimPaid, claimBatch };
