'use strict';

// 生成各密度的应用图标 PNG（纯 Node，无图像库依赖）
const zlib = require('zlib');
const fs = require('fs');
const path = require('path');

const TABLE = (() => {
  const t = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    t[n] = c;
  }
  return t;
})();

function crc32(buf) {
  let c = -1;
  for (let i = 0; i < buf.length; i++) c = TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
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

function dist(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const l2 = dx * dx + dy * dy;
  let t = l2 ? ((px - x1) * dx + (py - y1) * dy) / l2 : 0;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

const STROKES = [
  [75, 96, 176, 96], [150, 70, 176, 96], [150, 122, 176, 96],
  [181, 160, 80, 160], [106, 134, 80, 160], [106, 186, 80, 160]
];

function makePng(size) {
  const px = Buffer.alloc(size * size * 4);
  const scale = size / 256;
  const r = 56 * scale;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const cx = Math.min(Math.max(x + 0.5, r), size - r);
      const cy = Math.min(Math.max(y + 0.5, r), size - r);
      if (Math.hypot(x + 0.5 - cx, y + 0.5 - cy) > r) continue;
      const t = (x + y) / (size * 2);
      let cr = Math.round(99 + (67 - 99) * t);
      let cg = Math.round(102 + (56 - 102) * t);
      let cb = Math.round(241 + (202 - 241) * t);
      const sx = (x + 0.5) / scale;
      const sy = (y + 0.5) / scale;
      if (STROKES.some((s) => dist(sx, sy, ...s) < 8.5)) {
        cr = 255; cg = 255; cb = 255;
      }
      const i = (y * size + x) * 4;
      px[i] = cr; px[i + 1] = cg; px[i + 2] = cb; px[i + 3] = 255;
    }
  }
  const raw = Buffer.alloc(size * (1 + size * 4));
  for (let y = 0; y < size; y++) {
    raw[y * (1 + size * 4)] = 0;
    px.copy(raw, y * (1 + size * 4) + 1, y * size * 4, (y + 1) * size * 4);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0))
  ]);
}

const resDir = path.join(__dirname, 'android', 'app', 'src', 'main', 'res');
const densities = {
  'mipmap-mdpi': 48,
  'mipmap-hdpi': 72,
  'mipmap-xhdpi': 96,
  'mipmap-xxhdpi': 144,
  'mipmap-xxxhdpi': 192
};

for (const [dir, size] of Object.entries(densities)) {
  const png = makePng(size);
  for (const name of ['ic_launcher.png', 'ic_launcher_round.png']) {
    const file = path.join(resDir, dir, name);
    if (fs.existsSync(file)) fs.writeFileSync(file, png);
  }
  console.log(dir, size + 'x' + size);
}
