const shortText = (value) =>
  typeof value === 'string' && value.trim().length > 0 && value.length <= 240;
const digest = async (bytes) =>
  Array.from(
    new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)),
    (b) => b.toString(16).padStart(2, '0'),
  ).join('');

function localDate() {
  return new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'Asia/Jerusalem',
  }).format(new Date());
}

export { shortText, digest, localDate };

export const hashText = text => digest(new TextEncoder().encode(text));
