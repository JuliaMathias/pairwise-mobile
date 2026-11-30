const WHITE = [255, 255, 255];
const INK = [7, 8, 10];
const NIGHT = [16, 17, 22];

function blend(from, to, amount) {
  return from.map((channel, i) => Math.round(channel * (1 - amount) + to[i] * amount));
}

function hex(rgb) {
  return '#' + rgb.map(channel => channel.toString(16).padStart(2, '0')).join('');
}

function luminance(rgb) {
  const linear = rgb.map(channel => {
    const value = channel / 255;
    return value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4;
  });
  return linear[0] * .2126 + linear[1] * .7152 + linear[2] * .0722;
}

export function coverPalette(pixels) {
  const buckets = new Map();
  const totals = [0, 0, 0];
  let weightSum = 0;
  for (let i = 0; i < pixels.length; i += 4) {
    if (pixels[i + 3] < 128) continue;
    const rgb = [pixels[i], pixels[i + 1], pixels[i + 2]];
    const chroma = Math.max(...rgb) - Math.min(...rgb);
    const weight = (32 + chroma) * pixels[i + 3] / 255;
    rgb.forEach((channel, index) => { totals[index] += channel * weight; });
    weightSum += weight;

    const key = rgb.map(channel => channel >> 5).join();
    const bucket = buckets.get(key) ?? { totals: [0, 0, 0], count: 0, score: 0 };
    rgb.forEach((channel, index) => { bucket.totals[index] += channel; });
    bucket.count++;
    bucket.score += (1 + chroma / 112) * (Math.max(...rgb) < 24 ? .2 : 1);
    buckets.set(key, bucket);
  }
  const selected = [];
  for (const bucket of [...buckets.values()].sort((a, b) => b.score - a.score)) {
    if (bucket.count < Math.max(2, pixels.length / 800)) continue;
    const color = bucket.totals.map(total => Math.round(total / bucket.count));
    const distinct = selected.every(other => Math.hypot(...color.map((channel, i) => channel - other[i])) >= 54);
    if (distinct) selected.push(color);
    if (selected.length === 3) break;
  }

  const fallback = weightSum ? totals.map(total => Math.round(total / weightSum)) : [96, 108, 124];
  return {
    suggested: (selected.length ? selected : [fallback]).map(hex),
    dark: {
      start: hex(fallback.map((value, index) => Math.round([28, 26, 33][index] + .25 * value))),
      end: hex(NIGHT),
      text: '#ffffff',
      secondary: '#dfdce5',
      accent: hex(fallback.map((value, index) => Math.round([92, 88, 94][index] + .57 * value))),
      darkInk: false,
    },
  };
}

export function colorGradient(color) {
  const rgb = color.slice(1).match(/../g).map(component => Number.parseInt(component, 16));
  const darkInk = luminance(rgb) >= .19;
  const text = hex(darkInk ? INK : WHITE);
  const shade = blend(rgb, darkInk ? INK : NIGHT, .24);
  // Keep both ends on the same side of the contrast threshold.
  const lighter = darkInk && luminance(shade) < .19;
  const start = lighter ? blend(rgb, WHITE, .22) : rgb;
  let end = lighter ? rgb : shade;
  if (hex(start) === hex(end)) end = blend(rgb, darkInk ? INK : WHITE, .09);
  return { start: hex(start), end: hex(end), text, secondary: text, accent: text, darkInk };
}
