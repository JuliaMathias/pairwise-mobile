let tick = 0;
const ticks = new Map();
globalThis.pairwiseJoinTick = key => {
  const done = ticks.get(key);
  ticks.delete(key);
  done?.();
};

function yieldToDevice() {
  if (!globalThis.PairwiseAndroid?.joinYield) return new Promise(resolve => setTimeout(resolve, 0));
  return new Promise(resolve => {
    const key = String(++tick);
    ticks.set(key, resolve);
    globalThis.PairwiseAndroid.joinYield(key);
  });
}

function pngChunk(type, data) {
  const name = new TextEncoder().encode(type);
  const chunk = new Uint8Array(data.length + 12);
  const view = new DataView(chunk.buffer);
  view.setUint32(0, data.length);
  chunk.set(name, 4);
  chunk.set(data, 8);
  let crc = 0xffffffff;
  for (let i = 4; i < chunk.length - 4; i++) {
    crc ^= chunk[i];
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
  }
  view.setUint32(chunk.length - 4, (crc ^ 0xffffffff) >>> 0);
  return chunk;
}

export async function encodeStripPng(width, height, strips) {
  const header = new Uint8Array(13);
  const view = new DataView(header.buffer);
  view.setUint32(0, width);
  view.setUint32(4, height);
  header[8] = 8;
  header[9] = 6;
  const parts = [new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), pngChunk('IHDR', header)];
  const iterator = strips[Symbol.asyncIterator]();
  const raw = new ReadableStream({
    async pull(controller) {
      try {
        const { value, done } = await iterator.next();
        if (done) controller.close();
        else controller.enqueue(value);
      } catch (error) { controller.error(error); }
    },
    cancel() { return iterator.return?.(); },
  });
  if (typeof CompressionStream !== 'undefined') {
    const reader = raw.pipeThrough(new CompressionStream('deflate')).getReader();
    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        parts.push(pngChunk('IDAT', value));
      }
    } finally { await reader.cancel(); }
  } else {
    // PNG uses a zlib stream. Stored deflate blocks work on older WebViews too.
    parts.push(pngChunk('IDAT', new Uint8Array([0x78, 0x01])));
    let a = 1, b = 0;
    const reader = raw.getReader();
    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        for (let offset = 0; offset < value.length; offset += 65535) {
          const bytes = value.subarray(offset, offset + 65535);
          for (const byte of bytes) { a = (a + byte) % 65521; b = (b + a) % 65521; }
          const block = new Uint8Array(5 + bytes.length);
          const blockView = new DataView(block.buffer);
          blockView.setUint16(1, bytes.length, true);
          blockView.setUint16(3, (~bytes.length) & 65535, true);
          block.set(bytes, 5);
          parts.push(pngChunk('IDAT', block));
        }
      }
    } finally { await reader.cancel(); }
    const end = new Uint8Array([1, 0, 0, 255, 255, 0, 0, 0, 0]);
    new DataView(end.buffer).setUint32(5, ((b << 16) | a) >>> 0);
    parts.push(pngChunk('IDAT', end));
  }
  parts.push(pngChunk('IEND', new Uint8Array()));
  return new Blob(parts, { type: 'image/png' });
}

export async function largeJoinPng(group, plan, borderColor) {
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('Could not prepare the image export.');
  const rowBytes = plan.width * 4 + 1;
  const bandHeight = Math.max(1, Math.min(128, Math.floor(4 * 1024 * 1024 / rowBytes)));
  const decoded = new Map();
  let decodedPixels = 0;
  async function getImage(index) {
    if (decoded.has(index)) {
      const image = decoded.get(index);
      decoded.delete(index);
      decoded.set(index, image);
      return image;
    }
    const pixels = group[index].width * group[index].height;
    while (decoded.size && decodedPixels + pixels > 48_000_000) {
      const oldest = decoded.keys().next().value;
      decoded.get(oldest).src = '';
      decoded.delete(oldest);
      decodedPixels -= group[oldest].width * group[oldest].height;
    }
    const image = new Image();
    image.src = group[index].url;
    await image.decode();
    decoded.set(index, image);
    decodedPixels += pixels;
    return image;
  }
  async function* strips() {
    try {
      for (let top = 0; top < plan.height; top += bandHeight) {
        const rows = Math.min(bandHeight, plan.height - top);
        const band = new Uint8Array(rows * rowBytes);
        for (let left = 0; left < plan.width; left += 4096) {
          canvas.width = Math.min(4096, plan.width - left);
          canvas.height = rows;
          ctx.setTransform(1, 0, 0, 1, -left, -top);
          if (plan.background) {
            ctx.fillStyle = plan.background;
            ctx.fillRect(left, top, canvas.width, rows);
          }
          ctx.fillStyle = borderColor;
          for (const rect of plan.frame) ctx.fillRect(...rect);
          for (let index = 0; index < group.length; index++) {
            const [x, y] = plan.positions[index];
            const size = plan.sizes[index];
            if (x >= left + canvas.width || x + size.width <= left || y >= top + rows || y + size.height <= top) continue;
            const image = await getImage(index);
            const source = plan.regions[index];
            ctx.drawImage(image, source.x, source.y, source.width, source.height, x, y, size.width, size.height);
          }
          const pixels = ctx.getImageData(0, 0, canvas.width, rows).data;
          for (let row = 0; row < rows; row++) {
            band.set(pixels.subarray(row * canvas.width * 4, (row + 1) * canvas.width * 4), row * rowBytes + 1 + left * 4);
          }
        }
        yield band;
        await yieldToDevice();
      }
    } finally {
      for (const image of decoded.values()) image.src = '';
      decoded.clear();
      canvas.width = canvas.height = 1;
    }
  }
  return encodeStripPng(plan.width, plan.height, strips());
}
