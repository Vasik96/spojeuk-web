import test from 'node:test';
import assert from 'node:assert/strict';
import { spreadLabels } from '../public/js/label-spread.js';

const lab = (x, y) => ({ x, y, hw: 20, hh: 10 });
const placed = (boxes, off) => boxes.map((b, i) => ({ ...b, x: b.x + off[i * 2], y: b.y + off[i * 2 + 1] }));
const overlaps = (a, b) => Math.abs(a.x - b.x) < a.hw + b.hw && Math.abs(a.y - b.y) < a.hh + b.hh;
function noOverlap(boxes) {
  for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) assert.ok(!overlaps(boxes[i], boxes[j]), `${i} × ${j}`);
}

test('osamocené štítky zůstanou na místě', () => {
  const off = spreadLabels([lab(0, 0), lab(100, 0), lab(0, 100)]);
  assert.deepEqual([...off], [0, 0, 0, 0, 0, 0]);
});

test('vlaky ve stejném bodě se rozestoupí kolem společného středu', () => {
  const boxes = [lab(50, 50), lab(50, 50), lab(52, 51)];
  const p = placed(boxes, spreadLabels(boxes));
  noOverlap(p);
  const cy = p.reduce((s, b) => s + b.y, 0) / 3, cx = p.reduce((s, b) => s + b.x, 0) / 3;
  assert.ok(Math.abs(cx - 50.7) < 1.5 && Math.abs(cy - 50.3) < 1.5, `${cx},${cy}`);
  for (const b of p) assert.ok(Math.abs(b.y - 50) <= 25, 'jen o kousek, ne daleko');
});

test('autobusy na točně: mřížka blízko místa, bez překryvu, sousední skupina se přidá', () => {
  const boxes = [];
  for (let i = 0; i < 8; i++) boxes.push(lab(200 + (i % 3) * 4, 200 + Math.floor(i / 3) * 3));
  boxes.push(lab(240, 205));               // vůz těsně vedle skupiny
  const p = placed(boxes, spreadLabels(boxes));
  noOverlap(p);
  for (const b of p) assert.ok(Math.hypot(b.x - 205, b.y - 203) < 80, `${b.x},${b.y}`);
});

test('hodně vozů: rychle a bez překryvu', () => {
  const boxes = [];
  for (let i = 0; i < 3000; i++) boxes.push(lab((i * 7919) % 4000, (i * 104729) % 3000));
  const t0 = performance.now();
  const p = placed(boxes, spreadLabels(boxes));
  assert.ok(performance.now() - t0 < 300);
  let bad = 0;
  for (let i = 0; i < p.length; i++) for (let j = i + 1; j < p.length; j++) if (overlaps(p[i], p[j])) bad++;
  assert.ok(bad < 15, `překryvů ${bad}`);
});
