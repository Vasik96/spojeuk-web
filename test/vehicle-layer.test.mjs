import test from 'node:test';
import assert from 'node:assert/strict';

globalThis.document = { createElement: () => ({ getContext: () => ({}) }) };
const { STYLES, lateMinutes, vehicleMode, vehicleStyle, baseStyle, vehicleCategory, mapLabelText } = await import('../public/js/vehicle-layer.js');
delete globalThis.document;

test('zpoždění ukazuje obrys, výplň zůstává v barvě druhu (i u autobusu a trolejbusu)', () => {
  const onTime = { mode: 'trolleybus', delay: 0 };
  const late = { mode: 'trolleybus', delay: 4 };

  assert.equal(vehicleStyle(onTime), 'TROLLEYBUS');
  assert.equal(STYLES[vehicleStyle(onTime)].color, '#009688');
  assert.equal(vehicleStyle(late), 'TROLLEYBUS');
  assert.equal(lateMinutes(late), 4);
  assert.equal(vehicleStyle({ mode: 'bus', delay: 10 }), 'BUS');
  assert.equal(lateMinutes({ mode: 'bus', delay: 10 }), 10);
  assert.equal(lateMinutes({ mode: 'tram', delay: 3 }), 0);
});

test('štítek vlaku: jen osobní vlak zkráceně "Os", ostatní celé označení', () => {
  assert.equal(mapLabelText({ train: true, line: 'Os 6805' }), 'Os');
  assert.equal(mapLabelText({ train: true, line: 'LE 1234' }), 'LE 1234');
  assert.equal(mapLabelText({ train: true, line: 'R 1322' }), 'R 1322');
  assert.equal(mapLabelText({ train: true, line: 'U5' }), 'U5');
  assert.equal(mapLabelText({ train: false, line: 'Os 1' }), 'Os 1');
});

test('trolejbusy se rozpoznávají jen podle mode z API', () => {
  assert.equal(vehicleStyle({ line: '70', source: 'dpmul', delay: 0 }), 'BUS');
  assert.equal(vehicleStyle({ line: '70', source: 'dpmul', agency: 'Dopravní podnik města Ústí nad Labem', delay: 0 }), 'BUS');
  assert.equal(vehicleMode({ mode: 'trolleybus' }), 'trolleybus');
  assert.equal(vehicleStyle({ mode: 'trolleybus', line: '70', delay: 0 }), 'TROLLEYBUS');
});

test('vánoční vůz: tmavě červený styl, ale druh dopravy a kategorie zůstávají', () => {
  const xmasTram = { mode: 'tram', delay: 0, christmas: true, line: '1' };
  assert.equal(vehicleStyle(xmasTram), 'CHRISTMAS');
  assert.equal(STYLES.CHRISTMAS.color, '#800000');
  assert.equal(baseStyle(xmasTram), 'TRAM');
  assert.equal(vehicleCategory(xmasTram), 'tram');
  assert.equal(vehicleStyle({ mode: 'tram', delay: 0, christmas: false }), 'TRAM');
});
