import { json, requireValid } from '../shared/http.js';

// Strip camera metadata (including location) from original JPEG documents.
// Preserve only the EXIF orientation field so upright phone images stay upright.
function orientation(segment) {
  if (
    segment.length < 14 ||
    segment[0] !== 69 ||
    segment[1] !== 120 ||
    segment[2] !== 105 ||
    segment[3] !== 102 ||
    segment[4] ||
    segment[5]
  )
    return 1;
  const view = new DataView(
    segment.buffer,
    segment.byteOffset + 6,
    segment.byteLength - 6,
  );
  const little = view.getUint16(0) === 0x4949;
  if (
    (!little && view.getUint16(0) !== 0x4d4d) ||
    view.getUint16(2, little) !== 42
  )
    return 1;
  const dir = view.getUint32(4, little);
  if (dir + 2 > view.byteLength) return 1;
  const fields = view.getUint16(dir, little);
  for (let i = 0; i < fields; i++) {
    const pos = dir + 2 + 12 * i;
    if (pos + 12 > view.byteLength) break;
    if (
      view.getUint16(pos, little) === 274 &&
      view.getUint16(pos + 2, little) === 3 &&
      view.getUint32(pos + 4, little) === 1
    ) {
      const value = view.getUint16(pos + 8, little);
      return value >= 1 && value <= 8 ? value : 1;
    }
  }
  return 1;
}
function orientationHeader(rotation) {
  // APP1 Exif, big-endian TIFF header, one SHORT field (orientation), no thumbnail.
  const header = new Uint8Array(36);
  header.set([0xff, 0xe1, 0, 34, 69, 120, 105, 102, 0, 0]);
  header.set([77, 77, 0, 42, 0, 0, 0, 8], 10);
  header.set([0, 1, 1, 18, 0, 3, 0, 0, 0, 1, 0, rotation], 18);
  return header;
}
function garmentFile(bytes, expected) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  requireValid(
    bytes.length > 10 &&
      view.getUint16(0) === 0xffd8 &&
      view.getUint16(bytes.length - 2) === 0xffd9,
    415,
  );
  let offset = 2,
    frame = false,
    rotation = 1;
  const parts = [bytes.subarray(0, 2)];
  let segments = 0;
  while (offset + 4 <= bytes.length) {
    requireValid(++segments <= 1024, 415);
    const start = offset;
    requireValid(bytes[offset++] === 255, 415);
    while (bytes[offset] === 255) offset++;
    requireValid(offset + 3 <= bytes.length, 415);
    const tag = bytes[offset++],
      len = view.getUint16(offset),
      end = offset + len;
    requireValid(len >= 2 && end <= bytes.length - 2, 415);
    if (tag === 0xda) {
      requireValid(frame && len >= 6 && end < bytes.length - 2, 415);
      if (rotation > 1) parts.splice(1, 0, orientationHeader(rotation));
      parts.push(bytes.subarray(start));
      return new File(parts, 'item.jpg', { type: 'image/jpeg' });
    }
    if ([0xc0, 0xc1, 0xc2].includes(tag)) {
      requireValid(len >= 11, 415);
      if (expected)
        requireValid(
          view.getUint16(offset + 3) === expected.height &&
            view.getUint16(offset + 5) === expected.width,
          415,
        );
      const pixels = view.getUint16(offset + 3) * view.getUint16(offset + 5);
      requireValid(pixels > 0 && pixels <= 32000000, 413);
      frame = true;
    }
    if (tag === 0xe1 && rotation === 1)
      rotation = orientation(bytes.subarray(offset + 2, end));
    // Keep JFIF, ICC and Adobe color information. Discard other APP and comment segments.
    if (
      tag !== 0xfe &&
      (tag < 0xe0 || tag > 0xef || [0xe0, 0xe2, 0xee].includes(tag))
    )
      parts.push(bytes.subarray(start, end));
    offset = end;
  }
  throw json({ error: 'Invalid JPEG' }, 415);
}

export { garmentFile };
