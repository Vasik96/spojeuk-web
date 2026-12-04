import test from 'node:test';
import assert from 'node:assert/strict';
import { spreadLabels } from '../public/js/label-spread.js';

const lab = (x, y) => ({ x, y, hw: 20, hh: 10 });

test('osamocené i jen dotýkající se štítky zůstanou na místě', () => {
  const { off, z } = spreadLabels([lab(0, 0), lab(100, 0), lab(0, 100), lab(30, 100)]);
  assert.deepEqual([...off], [0, 0, 0, 0, 0, 0, 0, 0]);
  assert.deepEqual([...z], [0, 0, 0, 0]);
});

test('vlaky na jednom místě: za sebou, jen o pár px, zadní horní', () => {
  const boxes = [lab(50, 52), lab(50, 50), lab(51, 51)];
  const { off, z } = spreadLabels(boxes);
  const y = boxes.map((b, i) => b.y + off[i * 2 + 1]);
  const x = boxes.map((b, i) => b.x + off[i * 2]);
  assert.ok(Math.max(...y) - Math.min(...y) <= 15, 'balíček je nízký');
  assert.equal(new Set(x).size, 1, 'pod sebou v jedné ose');
  assert.deepEqual([...z], [2, 0, 1]);              // nejvýš původně = vzadu
  assert.ok(y[1] < y[2] && y[2] < y[0]);
});

test('hustá oddálená mapa se neřetězí do mřížky', () => {
  // štítky každých 15 px: sousední se překrývají, ale nejsou na stejném místě
  const boxes = [];
  for (let i = 0; i < 40; i++) for (let j = 0; j < 40; j++) boxes.push(lab(i * 15, j * 25));
  const { off } = spreadLabels(boxes);
  for (const v of off) assert.equal(v, 0);
});

test('hodně vozů na jednom bodě: balíček zůstane malý', () => {
  const boxes = Array.from({ length: 12 }, () => lab(200, 200));
  const { off } = spreadLabels(boxes);
  for (let i = 0; i < 12; i++) assert.ok(Math.abs(off[i * 2 + 1]) <= 8 && off[i * 2] === 0);
});
