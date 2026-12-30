import { requireValid } from '../shared/http.js';

export function asDataUrl(bytes) {
  if (bytes.toBase64) return 'data:image/jpeg;base64,' + bytes.toBase64();
  const parts = [];
  for (let i = 0; i < bytes.length; i += 24576)
    parts.push(btoa(String.fromCharCode(...bytes.subarray(i, i + 24576))));
  return 'data:image/jpeg;base64,' + parts.join('');
}

export function imageBytes(result) {
  const data = result.data[0].b64_json;
  requireValid(typeof data === 'string' && data.length <= 16777216);
  const bytes =
    typeof Uint8Array.fromBase64 === 'function'
      ? Uint8Array.fromBase64(data)
      : Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
  return bytes;
}
