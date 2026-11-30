export function sharingDimensions(width, height) {
  const scale = Math.min(1, 1536 / Math.max(width, height), Math.sqrt(1_327_104 / (width * height)));
  return { width: Math.max(1, Math.floor(width * scale)), height: Math.max(1, Math.floor(height * scale)) };
}

export async function sharingImage(canvas) {
  // Preserve transparency, including transparent pixels inside imported PNGs.
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
  let transparent = false;
  for (let i = 3; i < pixels.length; i += 4) {
    if (pixels[i] < 255) { transparent = true; break; }
  }
  const type = transparent ? 'image/png' : 'image/jpeg';
  const encode = () => new Promise((resolve, reject) => canvas.toBlob(
    blob => blob ? resolve(blob) : reject(new Error('Could not encode the joined image.')), type, .92));
  let blob = await encode();
  while (blob.size > 1024 * 1024 && Math.min(canvas.width, canvas.height) > 1) {
    const copy = document.createElement('canvas');
    const scale = Math.min(.85, Math.sqrt(1024 * 1024 / blob.size) * .95);
    copy.width = Math.max(1, Math.floor(canvas.width * scale));
    copy.height = Math.max(1, Math.floor(canvas.height * scale));
    copy.getContext('2d').drawImage(canvas, 0, 0, copy.width, copy.height);
    canvas.width = copy.width;
    canvas.height = copy.height;
    canvas.getContext('2d').drawImage(copy, 0, 0);
    copy.width = copy.height = 1;
    blob = await encode();
  }
  return blob;
}
