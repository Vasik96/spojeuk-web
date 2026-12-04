import { test } from 'node:test';
import assert from 'node:assert/strict';
import { baseTrainNo, isRawTrainLine, resolveTrainLine, rememberTrainLine } from '../public/js/train-line.js';

const lines = { 1322: 'R14', 941: 'R10', 6031: 'S31', 7759: 'Os 7759', 1060: 'R14 (NAD)' };
const lookup = (n) => lines[n];

test('původní číslo varianty vlaku', () => {
  assert.equal(baseTrainNo('101322'), '1322');
  assert.equal(baseTrainNo('0201322'), '1322');
  assert.equal(baseTrainNo('300941'), '941');
  assert.equal(baseTrainNo('99999'), null);
  assert.equal(baseTrainNo('100000'), null);
});

test('surové označení vs. linka', () => {
  for (const l of ['Os 6805', 'R 300941 (NAD)', 'EC 100296', '', '?']) assert.ok(isRawTrainLine(l), l);
  for (const l of ['R14', 'S1', 'U5', 'R14 (NAD)', 'RE20', 'L4']) assert.ok(!isRawTrainLine(l), l);
});

test('varianta bez linky dostane linku původního vlaku', () => {
  assert.equal(resolveTrainLine('', '101322', lookup), 'R14');
  assert.equal(resolveTrainLine('R 101322', '101322', lookup), 'R14');
  assert.equal(resolveTrainLine('R 300941 (NAD)', '300941', lookup), 'R10 (NAD)');
  assert.equal(resolveTrainLine('Os 106031', '106031', lookup), 'S31');
  assert.equal(resolveTrainLine('Os 101060', '101060', lookup), 'R14');
  // vlastní linka má přednost, bez linky u původního čísla zůstane surové označení
  assert.equal(resolveTrainLine('L4', '116001', () => 'R22'), 'L4');
  assert.equal(resolveTrainLine('Os 107759', '107759', lookup), 'Os 107759');
  assert.equal(resolveTrainLine('Os 6805', '6805', lookup), 'Os 6805');
});

test('mapa čísel vlaků dává přednost skutečné lince', () => {
  const m = {};
  rememberTrainLine(m, '0941', 'R 941');
  rememberTrainLine(m, '941', 'R10');
  rememberTrainLine(m, '941', 'R10 (NAD)');
  assert.deepEqual(m, { 941: 'R10' });
});
