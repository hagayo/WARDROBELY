import { hashText } from '../shared/values.js';
import { conversation, say } from './messages.js';
import { menu, message, selfieCloset } from './selfie-menu.js';
import { claimUpload, changeUploads } from './state.js';
import { catalogKey } from '../domain/wardrobe.js';
import { render, save, scan } from '../features/selfies/import.js';
import { snapshot, take } from '../features/selfies/selection.js';
import { downloadGarment, sendMedia } from '../integrations/telegram.js';
import { readState } from '../repositories/state.js';

async function sendPreview(env, file, row, piece) {
  const caption = row.pieces.indexOf(piece) + 1 + '. ' + piece.description;
  const sent = await sendMedia(env, file, 'item.jpg', caption, { asFile: true });
  return sent?.document?.file_id;
}

const channel = { downloadGarment, menu, message, selfieCloset, sendPreview };

export async function selfieAction(env, u, ack) {
  const match =
    /^sf:([0-9a-f]{24}):(\d{1,6}):(scan|cancel|render|save|t\d{1,2})$/.exec(
      u.data,
    );
  if (!match) return ack('פעולה לא תקינה');
  const [, id, revision, op] = match;
  const bucket = env.WARDROBE_BUCKET;
  const row = await claimUpload(bucket, id, ack,
    (_, records) => take(records, id, Number(revision), op),
    'הבחירה השתנתה, בטיפול או פגה',
  );
  if (!row) return;
  const channelMessage = conversation(env, u.messageId);
  const edit = payload => channelMessage.edit(payload.text, payload.reply_markup);
  if (row.cancelled) return edit(message('הפעולה בוטלה'));
  let result;
  const paid = op === 'scan' || op === 'render';
  try {
    if (paid && !env.OPENAI_API_KEY) result = message('זיהוי מסלפי אינו מוגדר');
    else if (op.startsWith('t')) result = menu(id, row);
    else if (op === 'scan') {
      await edit(message('מזהה פריטים ומשווה לארון…'));
      result = await scan(env, id, row, channel);
    } else {
      const refs = await Promise.all(
        row.pieces.map((_, i) => hashText('retry:selfie:' + id + ':' + i)),
      );
      const guard = async (items) =>
        (await snapshot(items, refs)) === row.snapshot;
      if (!(await guard((await readState(bucket, catalogKey)).value.items))) {
        result = message(
          'הארון השתנה מאז הזיהוי. כדי למנוע כפילויות, בדוק את הארון לפני זיהוי חדש.',
          [[selfieCloset]],
        );
      } else if (op === 'render') {
        await edit(message('תמונות הפריטים לבדיקה לפני פרסום'));
        result = await render(env, id, row, channel);
      } else result = await save(env, id, row, guard, channel);
    }
  } catch {
    result = message(
      'הפעולה לא הושלמה. לא תתבצע בקשה חוזרת אוטומטית. בדוק את הארון לפני ניסיון נוסף.',
      [[selfieCloset]],
    );
  }
  const active = result.reply_markup.inline_keyboard
    .flat()
    .some((b) => b.callback_data);
  const current = await changeUploads(bucket, (records) => {
    if (records[id]?.revision !== row.revision || !records[id].working)
      return null;
    records[id] = active
      ? { ...row, working: false }
      : { expires: row.expires };
    return true;
  });
  if (!current) return;
  if (op === 'render' && row.pieces.some((p) => p.preview))
    return say(env, result.text, result.reply_markup).catch(() => edit(result));
  return edit(result);
}
