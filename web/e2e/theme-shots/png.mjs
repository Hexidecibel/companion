/** Just enough PNG (8-bit RGB / RGBA, not interlaced) to compare screenshots without a package. */
import { crc32, deflateSync, inflateSync } from 'node:zlib';

export function decodePng(buf) {
  let pos = 8;
  let head;
  const idat = [];
  while (pos < buf.length) {
    const len = buf.readUInt32BE(pos);
    const type = buf.toString('latin1', pos + 4, pos + 8);
    const data = buf.subarray(pos + 8, pos + 8 + len);
    if (type === 'IHDR') head = data;
    if (type === 'IDAT') idat.push(data);
    pos += 12 + len;
  }
  const width = head.readUInt32BE(0);
  const height = head.readUInt32BE(4);
  const bpp = { 2: 3, 6: 4 }[head[9]];
  if (head[8] !== 8 || !bpp || head[12] !== 0) throw new Error('unsupported PNG');
  const raw = inflateSync(Buffer.concat(idat));
  const stride = width * bpp;
  const px = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    const src = y * (stride + 1) + 1;
    const dst = y * stride;
    for (let x = 0; x < stride; x++) {
      const a = x >= bpp ? px[dst + x - bpp] : 0;
      const b = y ? px[dst + x - stride] : 0;
      let p = 0;
      if (filter === 1) p = a;
      else if (filter === 2) p = b;
      else if (filter === 3) p = (a + b) >> 1;
      else if (filter === 4) {
        const c = x >= bpp && y ? px[dst + x - stride - bpp] : 0;
        const pa = Math.abs(b - c);
        const pb = Math.abs(a - c);
        const pc = Math.abs(a + b - 2 * c);
        p = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      px[dst + x] = (raw[src + x] + p) & 255;
    }
  }
  return { width, height, bpp, px };
}

export function encodePng({ width, height, bpp, px }) {
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
    const out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE(crc32(body), body.length + 4);
    return out;
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(width, 0);
  head.writeUInt32BE(height, 4);
  head[8] = 8;
  head[9] = bpp === 4 ? 6 : 2;
  const stride = width * bpp;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) px.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', head), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0)),
  ]);
}

/**
 * Exact comparison: { changed, maxDelta, box, diff } where `diff` is a picture
 * of the second image, dimmed, with changed pixels in red. A size change counts
 * every pixel.
 */
export function comparePngs(bufA, bufB) {
  if (bufA.equals(bufB)) return { changed: 0, maxDelta: 0 };
  const a = decodePng(bufA);
  const b = decodePng(bufB);
  if (a.width !== b.width || a.height !== b.height) {
    return { changed: Math.max(a.width * a.height, b.width * b.height), maxDelta: 255, sizeChanged: true };
  }
  let changed = 0;
  let maxDelta = 0;
  let [x0, y0, x1, y1] = [Infinity, Infinity, -1, -1];
  const out = Buffer.alloc(b.width * b.height * 3);
  for (let i = 0; i < a.width * a.height; i++) {
    let delta = 0;
    for (let c = 0; c < 3; c++) {
      delta = Math.max(delta, Math.abs(a.px[i * a.bpp + c] - b.px[i * b.bpp + c]));
      out[i * 3 + c] = b.px[i * b.bpp + c] >> 2;
    }
    if (!delta) continue;
    changed++;
    maxDelta = Math.max(maxDelta, delta);
    out[i * 3] = 255;
    out[i * 3 + 1] = out[i * 3 + 2] = 0;
    const x = i % a.width;
    const y = (i - x) / a.width;
    x0 = Math.min(x0, x); x1 = Math.max(x1, x);
    y0 = Math.min(y0, y); y1 = Math.max(y1, y);
  }
  return {
    changed, maxDelta, box: changed ? [x0, y0, x1 - x0 + 1, y1 - y0 + 1] : undefined,
    diff: changed ? encodePng({ width: b.width, height: b.height, bpp: 3, px: out }) : undefined,
  };
}
