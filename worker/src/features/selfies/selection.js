import { digest } from '../../shared/values.js';

const hash = (text) => digest(new TextEncoder().encode(text));

const canSelect = (p) =>
  ['new', 'possible'].includes(p.status) && !p.failed && !p.saved;
const pending = (row) =>
  row.pieces
    .filter((p) => canSelect(p) && p.selected && !p.preview)
    .slice(0, row.batchSize);
const approved = (row) =>
  row.pieces.filter((p) => p.preview && p.selected && !p.saved);

// A Telegram callback is not an authorization to skip a prior stage. Bind each
// action to the exact selection shown and consume it before any paid request.
function take(records, id, revision, op) {
  const row = records[id];
  if (row?.mode !== 'selfie' || row.revision !== revision || row.working)
    return null;
  if (op === 'cancel') {
    records[id] = { expires: row.expires };
    return { cancelled: true };
  }
  if (op === 'scan') {
    if (revision !== 0 || row.pieces) return null;
  } else {
    if (!row.pieces) return null;
    if (op.startsWith('t')) {
      const p = row.pieces[Number(op.slice(1))];
      if (!p || !canSelect(p)) return null;
      p.selected = !p.selected;
    } else if (op === 'render' ? !pending(row).length : !approved(row).length)
      return null;
  }
  row.revision++;
  row.working = true;
  return row;
}

async function snapshot(items, ownRefs = []) {
  return hash(
    JSON.stringify(
      items
        .filter((item) => !ownRefs.includes(item.uploadRef))
        .map(({ id, image, category, description, shorts }) => [
          id,
          image,
          category,
          description,
          shorts,
        ]),
    ),
  );
}

export { take, snapshot, hash, pending, approved, canSelect };
