/**
 * 生成插件图标。没有引入图形库，直接手写 PNG 编码，
 * 避免为了几个图标多装一堆依赖。
 */
import { deflateSync } from 'node:zlib';
import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const outDir = resolve(here, '../public/icon');
mkdirSync(outDir, { recursive: true });

const BRAND = [47, 111, 237]; // #2f6fed
const WHITE = [255, 255, 255];

function crc32(buf) {
  let c;
  const table = [];
  for (let n = 0; n < 256; n++) {
    c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  let crc = 0xffffffff;
  for (const byte of buf) crc = table[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}

function png(size) {
  const r = Math.round(size * 0.22); // 圆角半径
  const rows = [];

  for (let y = 0; y < size; y++) {
    const row = [0]; // filter type 0
    for (let x = 0; x < size; x++) {
      const inCorner = (cx, cy) => (x - cx) ** 2 + (y - cy) ** 2 > r * r;
      let alpha = 255;
      if (x < r && y < r && inCorner(r, r)) alpha = 0;
      if (x >= size - r && y < r && inCorner(size - r - 1, r)) alpha = 0;
      if (x < r && y >= size - r && inCorner(r, size - r - 1)) alpha = 0;
      if (x >= size - r && y >= size - r && inCorner(size - r - 1, size - r - 1)) alpha = 0;

      // 中间画三条白色横线，像一张列表
      const pad = size * 0.24;
      const lineH = Math.max(1, Math.round(size * 0.085));
      const gap = Math.max(1, Math.round(size * 0.13));
      let isLine = false;
      for (let i = 0; i < 3; i++) {
        const top = pad + i * (lineH + gap);
        const width = i === 2 ? (size - pad * 2) * 0.6 : size - pad * 2;
        if (y >= top && y < top + lineH && x >= pad && x < pad + width) isLine = true;
      }

      const color = isLine ? WHITE : BRAND;
      row.push(color[0], color[1], color[2], alpha);
    }
    rows.push(Buffer.from(row));
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(Buffer.concat(rows), { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

for (const size of [16, 32, 48, 128]) {
  writeFileSync(resolve(outDir, `${size}.png`), png(size));
}
console.log('图标已生成：', outDir);
