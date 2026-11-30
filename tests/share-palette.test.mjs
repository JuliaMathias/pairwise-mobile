import test from 'node:test';
import assert from 'node:assert/strict';
import { colorGradient, coverPalette } from '../dist/share-palette.mjs';

test('suggests distinct dominant cover colors and ignores transparent pixels', () => {
  const pixels = [];
  for (const [rgb, count] of [
    [[161, 106, 107, 255], 35],
    [[163, 108, 109, 255], 35],
    [[91, 60, 43, 255], 25],
    [[222, 233, 237, 255], 10],
    [[0, 255, 0, 0], 100],
  ]) {
    for (let i = 0; i < count; i++) pixels.push(...rgb);
  }
  assert.deepEqual(coverPalette(pixels).suggested, ['#a26b6c', '#5b3c2b', '#dee9ed']);
  assert.equal(coverPalette([0, 0, 0, 0]).suggested.length, 1);
});

test('keeps distinct gradient stops and switches to dark ink on light colors', () => {
  for (const color of ['#ffffff', '#000000', '#101116', '#797979', '#777777', '#a26b6c']) {
    const theme = colorGradient(color);
    assert.notEqual(theme.start, theme.end);
    assert.equal(theme.darkInk, ['#ffffff', '#797979', '#a26b6c'].includes(color));
  }
});
