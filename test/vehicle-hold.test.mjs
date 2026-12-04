import test from 'node:test';
import assert from 'node:assert/strict';
import { VehicleHold, HOLD_MS } from '../public/js/vehicle-hold.js';
import { minutesUntil } from '../public/js/util.js';

const v = (uid, o = {}) => ({ uid, source: 'pid', id: 0, lat: 50, lng: 14, line: '13', cis: '', trip: '', ...o });
const other = v('d9', { source: 'dpmd', id: 9, lat: 50.7, line: '5' });

test('vypadlý vůz se drží HOLD_MS, pak zmizí', () => {
  const h = new VehicleHold();
  const a = v('v451', { id: 451 }), b = v('v452', { id: 452 });
  h.apply([a, b], 0);
  const held = h.apply([b], 6000);
  assert.deepEqual(held.map((x) => x.uid), ['v452', 'v451']);
  assert.equal(held[1], a, 'podržený je tentýž objekt');
  assert.deepEqual(h.apply([b], HOLD_MS).map((x) => x.uid), ['v452', 'v451']);
  assert.deepEqual(h.apply([b], HOLD_MS + 1000).map((x) => x.uid), ['v452']);
});

test('vrácený vůz nahradí podrženou kopii', () => {
  const h = new VehicleHold();
  h.apply([v('v451')], 0);
  h.apply([other], 6000);
  const back = v('v451');
  const out = h.apply([back], 12000);
  assert.equal(out[0], back);
  assert.equal(out.filter((x) => x.uid === 'v451').length, 1);
});

test('uid podle polohy se nedrží, prázdná odpověď mapu vyprázdní', () => {
  const h = new VehicleHold();
  h.apply([v('p50.0000,14.0000'), other], 0);
  assert.deepEqual(h.apply([other], 6000), [other]);
  h.apply([v('v1', { id: 1 }), other], 7000);
  assert.deepEqual(h.apply([], 8000), []);
  assert.deepEqual(h.apply([other], 9000), [other], 'po prázdné odpovědi se nic nedrží');
});

test('tentýž vůz pod novým uid / z jiného zdroje se nezdvojí', () => {
  const h = new VehicleHold();
  h.apply([v('v451', { id: 451 })], 0);
  const renamed = v('x451', { id: 451 });
  assert.deepEqual(h.apply([renamed], 6000), [renamed]);
  const h2 = new VehicleHold();
  h2.apply([v('v451', { source: 'dpmul', id: 451, _tid: 77 })], 0);
  const duk = v('p50.0007,14', { source: 'duk', lat: 50.0007, _tid: 77 });
  assert.deepEqual(h2.apply([duk], 6000), [duk]);
  const h3 = new VehicleHold();
  h3.apply([v('d834', { source: 'dpmd', id: 834 })], 0);
  assert.deepEqual(h3.apply([v('v834', { source: 'duk', id: 834 })], 6000).map((x) => x.uid), ['v834', 'd834'],
    'stejné číslo z jiného zdroje je jiný vůz');
});

test('minuty do odjezdu nahoru jako v appce', () => {
  const at = 16 * 3600 + 6 * 60;
  assert.equal(minutesUntil(at, 15 * 3600 + 55 * 60 + 30), 11);
  assert.equal(minutesUntil(at, 16 * 3600 + 5 * 60 + 59), 1);
  assert.equal(minutesUntil(at, at), 0);
  assert.equal(minutesUntil(at, at + 90), -1);
});

test('detail najde podržený i přejmenovaný vůz', () => {
  const h = new VehicleHold(60_000);
  const a = { uid: 'duk:1', source: 'duk', id: '1', line: 'R14', cis: '', trip: '', _tid: 7, lat: 50.7, lng: 14.2 };
  const other = { uid: 'duk:2', source: 'duk', id: '2', line: '5', lat: 50.6, lng: 14.0 };
  h.apply([a, other], 0);
  h.apply([other], 10_000);                       // a vypadl: na mapě i v detailu zůstává
  assert.equal(h.held('duk:1', 10_000), a);
  assert.equal(h.held('duk:1', 80_000), null);    // po době podržení už ne
  const b = { ...a, uid: 'train:101322', source: 'train', id: '' };
  h.apply([b, other], 20_000);                    // týž vlak z jiného zdroje
  assert.equal(h.renamedTo('duk:1'), 'train:101322');
});
