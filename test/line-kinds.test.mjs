import test from 'node:test';
import assert from 'node:assert/strict';
import { lineKind, learnLineKind, resetLineKinds, LineKindBatch, applyLineKindBatch, UNLEARN_STREAK } from '../public/js/line-kinds.js';
import { t, LANG } from '../public/js/i18n.js';

test('druh linky ze živých dat: dopravce + linka, autobus nic nepřepíše', () => {
  resetLineKinds();
  const dpmul = 'Dopravní podnik města Ústí nad Labem a.s.';
  assert.equal(lineKind(dpmul, '72'), null);
  learnLineKind(dpmul, ' 72', 'trolleybus');
  learnLineKind(dpmul, '72', 'bus');
  assert.equal(lineKind(dpmul, '72'), 'trolleybus');
  assert.equal(lineKind('Arriva Teplice', '72'), null, 'stejné číslo u jiného dopravce');
});

const dpmul = 'Dopravní podnik města Ústí nad Labem a.s.';
const batch = (...modes) => { const b = new LineKindBatch(); for (const m of modes) b.add(dpmul, '83', m); return b; };

test('opakovaně jen autobusy odnaučí chybně naučený trolejbus (linka 83)', () => {
  resetLineKinds();
  learnLineKind(dpmul, '83', 'trolleybus');
  for (let i = 0; i < UNLEARN_STREAK - 1; i++) {
    applyLineKindBatch(batch('bus'));
    assert.equal(lineKind(dpmul, '83'), 'trolleybus');
  }
  applyLineKindBatch(batch('bus'));
  assert.equal(lineKind(dpmul, '83'), null);
});

test('smíšený snímek trolejbus drží a vynuluje počítadlo autobusů', () => {
  resetLineKinds();
  learnLineKind(dpmul, '83', 'trolleybus');
  for (let i = 0; i < UNLEARN_STREAK - 1; i++) applyLineKindBatch(batch('bus'));
  applyLineKindBatch(batch('trolleybus', 'bus', 'bus'));
  applyLineKindBatch(batch('bus'));
  assert.equal(lineKind(dpmul, '83'), 'trolleybus');
});

test('ojedinělý trolejbus mezi autobusy autobusovou linku nenaučí', () => {
  resetLineKinds();
  applyLineKindBatch(batch('bus', 'bus', 'trolleybus'));
  assert.equal(lineKind(dpmul, '83'), null);
  applyLineKindBatch(batch('trolleybus'));
  assert.equal(lineKind(dpmul, '83'), 'trolleybus');
});

test('mimo prohlížeč je jazyk čeština, množná čísla', () => {
  assert.equal(LANG, 'cs');
  assert.equal(t('n.transfers', { n: 0 }), 'přímý spoj');
  assert.equal(t('n.stops', { n: 3 }), '3 zastávky');
  assert.equal(t('n.midStops', { n: 5 }), '5 mezizastávek');
  assert.equal(t('delay', { n: 4 }), 'Zpoždění 4 min');
});
