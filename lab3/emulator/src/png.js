// Мінімальний кодувальник PNG (RGB, 8 біт) — щоб «камера» надсилала справжнє зображення
// без зовнішніх бібліотек. Формат: сигнатура + чанки IHDR, IDAT (zlib), IEND.
const zlib = require('node:zlib');

function chunk(type, data) {
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const out = Buffer.alloc(body.length + 8);
  out.writeUInt32BE(data.length, 0);
  body.copy(out, 4);
  out.writeUInt32BE(zlib.crc32(body), body.length + 4);
  return out;
}

// Градієнт із шумом; frame зсуває кольори, тому кожен знімок відрізняється від попереднього
function createSnapshot(frame = 0, width = 320, height = 240) {
  const raw = Buffer.alloc((width * 3 + 1) * height);
  let p = 0;
  for (let y = 0; y < height; y++) {
    raw[p++] = 0; // фільтр рядка: None
    for (let x = 0; x < width; x++) {
      const noise = Math.random() * 24;
      raw[p++] = ((x / width) * 200 + frame * 17 + noise) & 255;
      raw[p++] = ((y / height) * 200 + frame * 5 + noise) & 255;
      raw[p++] = (120 + frame * 29 + noise) & 255;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // біт на канал
  ihdr[9] = 2; // колірна модель RGB
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

module.exports = { createSnapshot };
