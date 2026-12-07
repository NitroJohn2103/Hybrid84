// Ritar appikonerna (kettlebell med "84") som PNG utan beroenden.
// Kör: node tools/make-icons.mjs
import { writeFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';

const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc = buf => { let c = 0xffffffff; for (const b of buf) c = crcTable[(c ^ b) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
const chunk = (type, data) => {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const c = Buffer.alloc(4); c.writeUInt32BE(crc(td));
  return Buffer.concat([len, td, c]);
};

const DIGITS = {
  8: ['.###.', '#...#', '#...#', '.###.', '#...#', '#...#', '.###.'],
  4: ['...#.', '..##.', '.#.#.', '#..#.', '#####', '...#.', '...#.'],
};
const CELL = 0.03, TW = 11 * CELL, TH = 7 * CELL, TX = 0.5 - TW / 2, TY = 0.63 - TH / 2;
function inText(x, y) {
  const cx = Math.floor((x - TX) / CELL), cy = Math.floor((y - TY) / CELL);
  if (cy < 0 || cy > 6 || cx < 0 || cx > 10 || cx === 5) return false;
  const g = cx < 5 ? DIGITS[8] : DIGITS[4];
  return g[cy][cx < 5 ? cx : cx - 6] === '#';
}
// 0 = bakgrund, 1 = orange, 2 = text
function shade(x, y) {
  const body = (x - 0.5) ** 2 + (y - 0.63) ** 2 < 0.27 ** 2;
  if (body) return inText(x, y) ? 2 : 1;
  const r = Math.hypot(x - 0.5, y - 0.36);
  if (y < 0.48 && r < 0.21 && r > 0.13) return 1;
  return 0;
}
const COL = [[11, 11, 12], [255, 122, 26], [11, 11, 12]];

function icon(size, file) {
  const SS = 4;
  const raw = Buffer.alloc(size * (size * 3 + 1));
  for (let py = 0; py < size; py++) {
    raw[py * (size * 3 + 1)] = 0;
    for (let px = 0; px < size; px++) {
      const acc = [0, 0, 0];
      for (let sy = 0; sy < SS; sy++) for (let sx = 0; sx < SS; sx++) {
        const c = COL[shade((px + (sx + 0.5) / SS) / size, (py + (sy + 0.5) / SS) / size)];
        acc[0] += c[0]; acc[1] += c[1]; acc[2] += c[2];
      }
      const o = py * (size * 3 + 1) + 1 + px * 3;
      for (let i = 0; i < 3; i++) raw[o + i] = Math.round(acc[i] / (SS * SS));
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; ihdr[9] = 2; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  const png = Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0)),
  ]);
  writeFileSync(new URL('../' + file, import.meta.url), png);
}
icon(180, 'apple-touch-icon.png');
icon(192, 'icon-192.png');
icon(512, 'icon-512.png');
console.log('Ikoner skrivna');
