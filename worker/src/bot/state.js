import { changeRecords } from '../repositories/state.js';

export const uploadLedger = 'internal/telegram-uploads.json';
export const changeUploads = (bucket, apply) => changeRecords(bucket, uploadLedger, apply);

// Commit the feature's transition before acknowledging or starting any work.
export async function claimUpload(bucket, id, ack, transition, stale = 'הבקשה כבר טופלה או פגה') {
  const claim = await changeUploads(bucket, (records, now) =>
    transition(records[id], records, now),
  );
  await ack(claim ? undefined : stale);
  return claim;
}
