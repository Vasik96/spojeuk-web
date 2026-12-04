import test from 'node:test';
import assert from 'node:assert/strict';
import { stackLabels, STACK_ZOOM } from '../public/js/label-spread.js';

// metry → světové souřadnice 0..1 kolem Ústí (50,66° s. š.)
const W = 40_075_016 * Math.cos((50.66 * Math.PI) / 180);
const at = (mx, my) => [0.54 + mx / W, 0.34 + my / W];
const run = (pts) => stackLabels(pts.map((p) => p[0]), pts.map((p) => p[1]));

test('vozy daleko od sebe: žádný balíček', () => {
  const { dy, z } = run([at(0, 0), at(200, 0), at(0, 200)]);
  assert.deepEqual([...dy], [0, 0, 0]);
  assert.deepEqual([...z], [0, 0, 0]);
});

test('vlaky ve stanici: za sebou, jen svisle o pár px, severní vzadu', () => {
  const { dy, z } = run([at(0, 20), at(5, 0), at(10, 10)]);   // y roste k jihu
  assert.deepEqual([...z], [2, 0, 1]);
  assert.deepEqual([...dy], [5, -5, 0]);
});

test('posun nezávisí na zoomu (počítá se v pevném měřítku)', () => {
  assert.equal(STACK_ZOOM, 15);
  const a = run([at(0, 0), at(3, 3)]), b = run([at(0, 0), at(3, 3)]);
  assert.deepEqual([...a.dy], [...b.dy]);
});

test('hodně vozů na jednom bodě: balíček zůstane malý; husté město se neslije', () => {
  const one = run(Array.from({ length: 12 }, () => at(0, 0)));
  for (const v of one.dy) assert.ok(Math.abs(v) <= 8);
  const city = [];
  for (let i = 0; i < 30; i++) for (let j = 0; j < 30; j++) city.push(at(i * 150, j * 150));
  for (const v of run(city).dy) assert.equal(v, 0);
});
