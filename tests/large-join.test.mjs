import test from 'node:test';
import assert from 'node:assert/strict';
import { inflateSync } from 'node:zlib';
import { encodeStripPng } from '../dist/large-join.mjs';
import { crc32 } from '../dist/core.mjs';

async function verify(width, height) {
  async function* strips() {
    for (let y = 0; y < height; y++) {
      const row = new Uint8Array(width * 4 + 1);
      for (let x = 0; x < width; x++) row.set([x % 256, y % 256, 50, x % 2 ? 255 : 0], 1 + 4 * x);
      yield row;
    }
  }
  const png = Buffer.from(await (await encodeStripPng(width, height, strips())).arrayBuffer());
  const compressed = [];
  for (let offset = 8; offset < png.length;) {
    const length = png.readUInt32BE(offset);
    const name = png.toString('ascii', offset + 4, offset + 8);
    assert.equal(crc32(png.subarray(offset + 4, offset + 8 + length)), png.readUInt32BE(offset + 8 + length));
    if (name === 'IHDR') {
      assert.equal(png.readUInt32BE(offset + 8), width);
      assert.equal(png.readUInt32BE(offset + 12), height);
    }
    if (name === 'IDAT') compressed.push(png.subarray(offset + 8, offset + 8 + length));
    offset += length + 12;
  }
  const raw = inflateSync(Buffer.concat(compressed));
  assert.equal(raw.length, (width * 4 + 1) * height);
  const last = (height - 1) * (width * 4 + 1) + 1 + (width - 1) * 4;
  assert.deepEqual([...raw.subarray(last, last + 4)], [(width - 1) % 256, (height - 1) % 256, 50, (width - 1) % 2 ? 255 : 0]);
}

test('PNG strips preserve pixels, transparency and dimensions beyond canvas edge limits', async () => {
  await verify(17001, 3);
  await verify(3, 17001);
});

test('older WebView fallback produces valid PNG deflate and checksums', async () => {
  const compression = globalThis.CompressionStream;
  try {
    globalThis.CompressionStream = undefined;
    await verify(17001, 3);
  } finally { globalThis.CompressionStream = compression; }
});
