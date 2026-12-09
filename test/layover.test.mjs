import test from 'node:test';
import assert from 'node:assert/strict';

const { detectLayover } = await import('../public/js/live.js');

const now = { day: '20261209', sec: 10 * 3600 };   // 10:00
const nowMs = 1_000_000_000;
const first = { t: 10 * 3600 + 600, lat: 50.66, lng: 14.03, name: 'Divadlo' };   // odjezd 10:10
const last = { t: 10 * 3600 + 3000, lat: 50.70, lng: 14.10, name: 'Skalka' };

test('vůz na výchozí zastávce před odjezdem čeká v točně, odjezd posune kladné zpoždění', () => {
  const l = detectLayover({ lat: 50.6601, lng: 14.0301, delay: 2, ageSec: 10 }, first, last, false, now, nowMs);
  assert.equal(l.kind, 'start');
  assert.equal(l.stop, 'Divadlo');
  assert.equal(l.departAt, nowMs + (600 + 120) * 1000);
});

test('záporné zpoždění odjezd neuspíší', () => {
  const l = detectLayover({ lat: 50.66, lng: 14.03, delay: -3, ageSec: 0 }, first, last, false, now, nowMs);
  assert.equal(l.departAt, nowMs + 600 * 1000);
});

test('mimo výchozí zastávku: spoj ještě nevyjel, ale jen do 30 min před odjezdem', () => {
  assert.equal(detectLayover({ lat: 50.5, lng: 14.2, delay: 0, ageSec: 0 }, first, last, false, now, nowMs).kind, 'before');
  const far = { ...first, t: 10 * 3600 + 3600 };
  assert.equal(detectLayover({ lat: 50.5, lng: 14.2, delay: 0, ageSec: 0 }, far, last, false, now, nowMs), null);
});

test('po příjezdu na konečnou: dojel; na trase nic', () => {
  const later = { day: now.day, sec: 10 * 3600 + 3100 };
  assert.equal(detectLayover({ lat: 50.7001, lng: 14.1001, delay: 0, ageSec: 0 }, first, last, false, later, nowMs).kind, 'end');
  const mid = { day: now.day, sec: 10 * 3600 + 1500 };
  assert.equal(detectLayover({ lat: 50.68, lng: 14.06, delay: 0, ageSec: 0 }, first, last, false, mid, nowMs), null);
});

test('stará poloha se nepočítá', () => {
  assert.equal(detectLayover({ lat: 50.66, lng: 14.03, delay: 0, ageSec: 400 }, first, last, false, now, nowMs), null);
});

const { routeBearingAt } = await import('../public/js/live.js');

test('směr šipky z trasy: úsek u vozu, u trasy tam a zpět podle směru jízdy, daleko od trasy nic', () => {
  const north = [[50.0, 14.0], [50.01, 14.0]];
  assert.ok(Math.abs(routeBearingAt(north, 50.005, 14.0001) - 0) < 1);
  // smyčka po stejné ulici: tam na sever, zpět na jih
  const loop = [[50.0, 14.0], [50.01, 14.0], [50.01, 14.00005], [50.0, 14.00005]];
  assert.ok(Math.abs(routeBearingAt(loop, 50.005, 14.00002, 175) - 180) < 1);
  assert.ok(Math.abs(routeBearingAt(loop, 50.005, 14.00002, 10) - 0) < 1);
  // trasa proti skutečnému pohybu (špatně přiřazený spoj) se nebere
  assert.equal(routeBearingAt(north, 50.005, 14.0, 180), null);
  assert.equal(routeBearingAt(north, 50.005, 14.01, null), null);
});
