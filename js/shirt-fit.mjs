// Conservative detector for a short-sleeve shirt draped over an edge.
// Coordinates are measured on a white cutout, never on a full outfit.
const clamp = (n, min, max) => Math.max(min, Math.min(max, n));
function median(values) {
  return values.sort((a, b) => a - b)[values.length >> 1];
}

export function drapedShirt({ data, width, height }) {
  const rows = [],
    bottom = new Int32Array(width).fill(-1);
  let left = width,
    right = -1;
  for (let y = 0; y < height; y++) {
    let l = width,
      r = -1,
      count = 0;
    for (let x = 0; x < width; x++) {
      const i = 4 * (y * width + x);
      if (
        data[i + 3] < 200 ||
        Math.min(data[i], data[i + 1], data[i + 2]) > 196
      )
        continue;
      l = Math.min(l, x);
      r = x;
      count++;
      bottom[x] = y;
    }
    if (!count) continue;
    left = Math.min(left, l);
    right = Math.max(right, r);
    rows.push({ y, l, r, count });
  }
  if (!rows.length) return null;
  const top = rows[0].y,
    end = rows.at(-1).y;
  const w = right - left + 1,
    h = end - top + 1,
    cx = (left + right) / 2;
  // Both the neck and hem must be visible. Sleeves can meet the side edges.
  if (
    w < 120 ||
    h / w < 0.64 ||
    h / w > 0.84 ||
    rows.length !== h ||
    top === 0 ||
    end === height - 1
  )
    return null;
  const band = (a, b) => rows.slice(Math.floor(a * h), Math.ceil(b * h));
  const span = (row) => row.r - row.l + 1;
  const breadth = (a, b) => median(band(a, b).map(span)) / w;
  const chest = breadth(0.5, 0.61),
    waist = breadth(0.74, 0.84);
  if (
    breadth(0, 0.07) > 0.5 ||
    breadth(0.24, 0.35) < 0.94 ||
    chest < 0.58 ||
    chest > 0.75 ||
    waist < chest * 1.03 ||
    waist > chest * 1.17 ||
    breadth(0.89, 0.93) < 0.55
  )
    return null;
  // Reject disconnected pieces, low contrast, strong perspective or tilt.
  if (
    [...band(0.23, 0.37), ...band(0.5, 0.91)].some(
      (row) =>
        row.count < 0.9 * span(row) ||
        Math.abs((row.l + row.r) / 2 - cx) > 0.045 * w,
    )
  )
    return null;

  const center = Math.round(
    median(band(0.6, 0.88).map((row) => (row.l + row.r) / 2)),
  );
  const radius = (chest * w) / 2;
  const hem = (a, b) =>
    median(
      Array.from(
        bottom.slice(
          Math.round(center + a * radius),
          Math.round(center + b * radius),
        ),
      ),
    );
  const baseline = hem(-0.42, 0.42);
  // Two hanging corners AND a shadow across the lower fold. A boxy cut,
  // a printed stripe or a single wrinkle alone must never trigger a warp.
  for (const side of [-1, 1]) {
    const drop =
      side < 0 ? hem(-0.85, -0.65) - baseline : hem(0.65, 0.85) - baseline;
    if (drop < 0.022 * h || drop > 0.09 * h) return null;
  }
  let shadows = 0;
  for (let n = -4; n <= 4; n++) {
    const x = Math.round(center + (radius * n) / 6);
    const tone = (a, b) =>
      median(
        band(a, b).map(({ y }) => {
          const i = 4 * (y * width + x);
          return (data[i] + 2 * data[i + 1] + data[i + 2]) / 4;
        }),
      );
    const mid = tone(0.58, 0.7),
      low = tone(0.85, 0.91);
    if (mid - low > 16 && low < 0.8 * mid) shadows++;
  }
  if (shadows < 7) return null;
  return {
    top,
    cx,
    w,
    center,
    baseline,
    bottom,
    radius,
    flare: waist / chest - 1,
  };
}

// Inverse map. Keep the collar close to its original scale, straighten the
// flared sides and ease the gathered hem towards its median height.
export function straighten(source, shape, target) {
  const { top, cx, w, center, baseline, bottom, radius, flare } = shape;
  const h = baseline - top,
    size = target.width;
  const blend = (t) => clamp(t, 0, 1);
  const smooth = (x) => {
    const k = Math.round(w * 0.015);
    let sum = 0;
    for (let i = -k; i <= k; i++)
      sum += clamp(bottom[x + i] - baseline, -0.025 * h, 0.06 * h);
    return sum / (2 * k + 1);
  };
  const hem = Array.from(bottom, (_, x) =>
    Math.abs(x - center) < radius * 0.96 ? smooth(x) : 0,
  );
  const dst = target.data,
    src = source.data;
  dst.fill(255);
  for (let j = 0; j < size; j++) {
    const v = (j + 0.5) / size;
    const upper = (0.36 - 0.025) * 1.29;
    const sy =
      top +
      h *
        (v < 0.36
          ? (v - 0.025) * 1.29
          : upper + ((v - 0.36) * (1 - upper)) / (0.975 - 0.36));
    const torso = blend((v - 0.48) / 0.18);
    const mid = cx + torso * (center - cx);
    const scale =
      1 +
      Math.min(0.1, flare) *
        blend((v - 0.48) / 0.28) *
        blend((0.96 - v) / 0.16);
    for (let i = 0; i < size; i++) {
      const u = (i + 0.5) / size - 0.5;
      const sleeve =
        blend((Math.abs(u) - 0.35) / 0.15) * blend((0.68 - v) / 0.14);
      const x =
        mid +
        u * w * scale +
        Math.sign(u) * sleeve * w * clamp((v - 0.18) * 0.4, 0.01, 0.14);
      if (x <= -1 || x >= source.width) continue;
      const ix = Math.max(0, Math.floor(x)),
        dx = Math.max(0, x - ix),
        nx = Math.min(ix + 1, source.width - 1);
      const fold = hem[ix] * (1 - dx) + hem[nx] * dx;
      const y =
        sy -
        sleeve * h * 0.11 * blend(v / 0.31) +
        fold * blend((v - 0.78) / 0.22) ** 2;
      if (y < 0 || y >= source.height - 1) continue;
      const iy = Math.floor(y),
        dy = y - iy;
      const p = 4 * (iy * source.width + ix),
        q = 4 * (iy * source.width + nx),
        step = source.width * 4;
      // Blend the edge with white when a sleeve meets the image boundary.
      const coverage = Math.min(1, x + 1, source.width - x);
      for (let c = 0; c < 3; c++)
        dst[4 * (j * size + i) + c] =
          255 * (1 - coverage) +
          coverage *
            ((1 - dy) * ((1 - dx) * src[p + c] + dx * src[q + c]) +
              dy * ((1 - dx) * src[p + step + c] + dx * src[q + step + c]));
    }
  }
}

export function fitThumbnail(image) {
  if (!image.isConnected || !image.naturalWidth) return;
  const canvas = document.createElement('canvas');
  const factor = Math.min(
    1,
    640 / Math.max(image.naturalWidth, image.naturalHeight),
  );
  canvas.width = Math.round(image.naturalWidth * factor);
  canvas.height = Math.round(image.naturalHeight * factor);
  const ctx = canvas.getContext('2d');
  ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
  const source = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const shape = drapedShirt(source);
  if (!shape) return;
  const size = Math.min(480, Math.max(320, shape.w));
  const target = ctx.createImageData(size, size);
  straighten(source, shape, target);
  canvas.width = canvas.height = Math.round(size * 1.09);
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  const pad = Math.floor((canvas.width - size) / 2);
  ctx.putImageData(target, pad, pad);
  image.src = canvas.toDataURL('image/png');
}
