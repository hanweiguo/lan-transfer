'use strict';

// 用纯 Node 生成一个 256x256 的 ICO（圆角渐变底 + 双向箭头），不依赖图像库
const zlib = require('zlib');
const fs = require('fs');
const path = require('path');

const SIZE = 256;
const pixels = Buffer.alloc(SIZE * SIZE * 4);

const CRC_TABLE = (() => {
  const table = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    table[n] = c;
  }
  return table;
})();

function crc32(buf) {
  let c = -1;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([len, body, crc]);
}

function distToSegment(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const l2 = dx * dx + dy * dy;
  let t = l2 ? ((px - x1) * dx + (py - y1) * dy) / l2 : 0;
  t = Math.max(0, Math.min(1, t));
  const qx = x1 + t * dx;
  const qy = y1 + t * dy;
  return Math.hypot(px - qx, py - qy);
}

const strokes = [
  [75, 96, 176, 96],
  [150, 70, 176, 96],
  [150, 122, 176, 96],
  [181, 160, 80, 160],
  [106, 134, 80, 160],
  [106, 186, 80, 160]
];

function roundedRectAlpha(x, y) {
  const r = 56;
  const insideX = x >= 0 && x <= SIZE;
  const insideY = y >= 0 && y <= SIZE;
  if (!insideX || !insideY) return 0;
  const cx = Math.min(Math.max(x, r), SIZE - r);
  const cy = Math.min(Math.max(y, r), SIZE - r);
  return Math.hypot(x - cx, y - cy) <= r ? 255 : 0;
}

for (let y = 0; y < SIZE; y++) {
  for (let x = 0; x < SIZE; x++) {
    const idx = (y * SIZE + x) * 4;
    const alpha = roundedRectAlpha(x + 0.5, y + 0.5);
    if (!alpha) continue;
    const t = (x + y) / (SIZE * 2);
    let r = Math.round(99 + (67 - 99) * t);
    let g = Math.round(102 + (56 - 102) * t);
    let b = Math.round(241 + (202 - 241) * t);
    let isStroke = false;
    for (const s of strokes) {
      if (distToSegment(x + 0.5, y + 0.5, ...s) < 8.5) {
        isStroke = true;
        break;
      }
    }
    if (isStroke) {
      r = 255; g = 255; b = 255;
    }
    pixels[idx] = r;
    pixels[idx + 1] = g;
    pixels[idx + 2] = b;
    pixels[idx + 3] = alpha;
  }
}

const raw = Buffer.alloc(SIZE * (1 + SIZE * 4));
for (let y = 0; y < SIZE; y++) {
  raw[y * (1 + SIZE * 4)] = 0;
  pixels.copy(raw, y * (1 + SIZE * 4) + 1, y * SIZE * 4, (y + 1) * SIZE * 4);
}

const ihdr = Buffer.alloc(13);
ihdr.writeUInt32BE(SIZE, 0);
ihdr.writeUInt32BE(SIZE, 4);
ihdr[8] = 8;
ihdr[9] = 6;
const png = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  chunk('IHDR', ihdr),
  chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
  chunk('IEND', Buffer.alloc(0))
]);

const header = Buffer.alloc(6);
header.writeUInt16LE(0, 0);
header.writeUInt16LE(1, 2);
header.writeUInt16LE(1, 4);

const entry = Buffer.alloc(16);
entry[0] = 0; // 256
entry[1] = 0; // 256
entry[2] = 0;
entry[3] = 0;
entry.writeUInt16LE(1, 4);
entry.writeUInt16LE(32, 6);
entry.writeUInt32LE(png.length, 8);
entry.writeUInt32LE(22, 12);

const out = path.join(__dirname, 'icon.ico');
fs.writeFileSync(out, Buffer.concat([header, entry, png]));
console.log('生成图标:', out, `(${png.length} bytes PNG)`);
