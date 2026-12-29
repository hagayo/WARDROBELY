import { styleFailure } from './style-errors.js';
import { changeRecords, localDate } from './core.js';
import {
  button,
  downloadGarment,
  say,
  sendImage,
  site,
  telegram,
  uploadLedger,
} from './telegram.js';
import { signTicket, ticketLifetime } from './grants.js';
import { claimPaid, monthlyRequestLimit } from './quota.js';
import { analyzePortrait, renderComparison } from './style-models.js';
import { readStyle, saveStyle, photoKey } from './style-store.js';

const LRI = String.fromCodePoint(0x2066);
const PDI = String.fromCodePoint(0x2069);

export function styleOffer(id) {
  return {
    text: 'התמונה תישלח ל־OpenAI לאבחון ולהדמיה, עד שתי בקשות בתשלום. התוצאה תישמר באופן פרטי במקום האבחון הקודם. הגוונים והסגנונות ישמשו להמלצות עתידיות. תמונת המקור לא תתווסף לארון.',
    reply_markup: {
      inline_keyboard: [
        [
          button('אבחון והדמיה בתשלום', 'style:' + id + ':run'),
          button('ביטול', 'style:' + id + ':cancel'),
        ],
      ],
    },
  };
}

async function present(env, report, note = '') {
  const rows = [];
  const lines = [
    'אבחון הצבעים והסטייל שלי',
    report.summary,
    '',
    report.hasPhoto ? 'הגוונים שלך לפי סדר הדירוג' : 'הגוונים שלך',
    ...report.colors.map(
      (x, i) =>
        i + 1 + '. ' + x.name + ' ' + LRI + x.hex + PDI + '\n' + x.reason,
    ),
    '',
    'סגנונות לבוש',
    ...report.styles.map((x) => x.name + ' - ' + x.reason),
  ];
  if (note) lines.push('', note);
  if (env.LOOK_PUBLISH_TOKEN?.length >= 32) {
    const grant = await signTicket(
      'style-' + report.id + '.' + (Date.now() + ticketLifetime),
      env.LOOK_PUBLISH_TOKEN,
    );
    rows.push([
      {
        text: 'לצפייה פרטית באתר למשך 10 דקות',
        url: site + '?view=style#style=' + encodeURIComponent(grant),
      },
    ]);
  }
  rows.push([button('אבחון חדש', 'style:new')]);
  await say(env, lines.join('\n'), { inline_keyboard: rows });
  if (report.hasPhoto)
    await sendImage(
      env,
      photoKey(report.id),
      'משמאל לימין: ' +
        [...report.colors.map((x) => x.name), 'לבן להשוואה'].join(' · '),
      { inline_keyboard: [] },
    ).catch(() =>
      say(env, 'ההדמיה נשמרה. אפשר לפתוח אותה שוב דרך ״הארון שלי״.'),
    );
}

export async function showStyle(env) {
  const report = await readStyle(env.WARDROBE_BUCKET);
  if (!report) return false;
  await present(env, report);
  return true;
}

export async function styleAction(env, u, id, op, ack) {
  const bucket = env.WARDROBE_BUCKET;
  // Consume the file reference before any remote call. Concurrent clicks
  // and replayed Make deliveries can never trigger another paid attempt.
  const file = await changeRecords(bucket, uploadLedger, (records) => {
    const row = records[id];
    if (row?.mode !== 'style' || !row.file) return null;
    records[id] = { expires: row.expires };
    return row.file;
  });
  if (!file) return ack('הבקשה כבר טופלה או פגה');
  await ack();
  const status = (text) =>
    telegram(env, 'editMessageText', {
      chat_id: env.TELEGRAM_CHAT_ID,
      message_id: Number(u.messageId),
      text,
      reply_markup: { inline_keyboard: [] },
    }).catch(() => say(env, text));
  if (op === 'cancel') return status('האבחון בוטל');
  if (!env.OPENAI_API_KEY) return status('האבחון בתשלום אינו פעיל כרגע');
  const previous = await readStyle(bucket);
  let portrait;
  try {
    portrait = new Uint8Array(
      await (await downloadGarment(env, file)).arrayBuffer(),
    );
  } catch {
    return status(
      'לא הצלחתי לקרוא את התמונה. שלח צילום פנים חדש כצילום רגיל או כקובץ JPG עד 12MB. לא הופעל אבחון.',
    );
  }
  const reserve = (stage) =>
    claimPaid(bucket, 'style:' + id + ':' + stage, localDate());
  await status('בודקת את התמונה ומאבחנת את הגוונים המתאימים לך…');
  const slot = await reserve('analysis');
  if (slot === 'limit')
    return status('הגעת למכסה של ' + monthlyRequestLimit + ' בקשות החודש');
  if (slot !== 'ok') return status('הבקשה כבר טופלה');
  let report;
  try {
    report = await analyzePortrait(env, portrait);
  } catch (error) {
    return status(
      'האבחון לא הושלם. ' +
        styleFailure('analysis', error) +
        '\nלא הופעלה הדמיה. אבחון קודם, אם קיים, לא השתנה ולא יתבצע ניסיון חוזר אוטומטי.',
    );
  }
  if (!report.usable)
    return status(report.summary + '\nלא נוצרה הדמיה. האבחון השמור לא השתנה.');
  let photo,
    note = '';
  try {
    if ((await reserve('comparison')) === 'ok')
      photo = await renderComparison(env, portrait, report.colors);
    else note = 'לא נותרה מכסה להדמיה. נשמר האבחון המילולי.';
  } catch (error) {
    note =
      'נשמר האבחון המילולי. ההדמיה לא התקבלה. ' +
      styleFailure('comparison', error) +
      ' לא יתבצע ניסיון חוזר אוטומטי.';
  }
  try {
    await saveStyle(bucket, previous, id, report, photo);
  } catch {
    return status(
      'שמירת האבחון לא אומתה. בדוק את האבחון דרך ״הארון שלי״ לפני ניסיון חדש.',
    );
  }
  await status('האבחון נשמר באופן פרטי.').catch(() => {});
  return present(env, { ...report, id, hasPhoto: !!photo }, note);
}
