import test from 'node:test';
import assert from 'node:assert/strict';
import { energyNeeded, totalPricePerKwh, windowCost, findOptimalWindow, nextBerlinTime } from '../js/optimizer.js';

const H = 3600000;
const Q = H / 4;
const mk = (prices, step = H, t0 = 0) => prices.map((price, i) => ({ start: t0 + i * step, end: t0 + (i + 1) * step, price }));

test('Energiebedarf inkl. Ladeverluste', () => {
  const e = energyNeeded({ capacityKwh: 60, socStart: 30, socTarget: 90, lossPct: 10 });
  assert.equal(e.battKwh, 36);
  assert.ok(Math.abs(e.gridKwh - 40) < 1e-9);
});

test('Endpreis aus Basispreis + Börsenpreis (mit/ohne MwSt.)', () => {
  assert.ok(Math.abs(totalPricePerKwh(100, 0.2, false) - 0.3) < 1e-12);
  assert.ok(Math.abs(totalPricePerKwh(100, 0.2, true) - 0.319) < 1e-12);
  assert.ok(Math.abs(totalPricePerKwh(-50, 0.2, false) - 0.15) < 1e-12);
});

test('Kosten eines Fensters mit Teil-Slots', () => {
  const slots = mk([0.3, 0.1, 0.2]);
  // 0,5 h à 0,3 + 1 h à 0,1 bei 10 kW = 1,5 + 1 = 2,5 €
  assert.ok(Math.abs(windowCost(slots, 0.5 * H, 2 * H, 10) - 2.5) < 1e-9);
  assert.equal(windowCost(slots, 2 * H, 4 * H, 10), null); // über Horizont hinaus
});

test('findet das günstigste zusammenhängende Fenster', () => {
  const slots = mk([0.5, 0.4, 0.1, 0.1, 0.4, 0.05, 0.6]);
  const best = findOptimalWindow(slots, { durationMs: 2 * H, powerKw: 11, earliest: 0 });
  assert.equal(best.start, 2 * H);
  assert.equal(best.end, 4 * H);
});

test('Teil-Ladedauer wird an den günstigsten Rand gelegt', () => {
  // 1,5 h Ladung: günstig 1 h (0,1) + halbe Stunde vom billigeren Nachbarn (0,2 statt 0,3)
  const slots = mk([0.9, 0.3, 0.1, 0.2, 0.9]);
  const best = findOptimalWindow(slots, { durationMs: 1.5 * H, powerKw: 10, earliest: 0 });
  assert.equal(best.start, 2 * H);
  assert.equal(best.end, 3.5 * H);
  assert.ok(Math.abs(best.cost - (1 * 10 * 0.1 + 0.5 * 10 * 0.2)) < 1e-9);
});

test('beachtet den frühesten Start (jetzt) mitten im Slot', () => {
  const slots = mk([0.01, 0.5, 0.5, 0.2], Q);
  const best = findOptimalWindow(slots, { durationMs: Q / 2, powerKw: 11, earliest: Q / 2 });
  assert.equal(best.start, Q / 2); // Rest des billigen aktuellen Slots
});

test('beachtet "Fertig bis" und Horizont', () => {
  const slots = mk([0.3, 0.2, 0.4, 0.01]);
  const best = findOptimalWindow(slots, { durationMs: H, powerKw: 11, earliest: 0, latest: 3 * H });
  assert.equal(best.start, H);
  assert.equal(findOptimalWindow(slots, { durationMs: 5 * H, powerKw: 11, earliest: 0 }), null);
});

test('Lücke in den Preisdaten wird nicht überbrückt', () => {
  const slots = [
    { start: 0, end: H, price: 0.3 },
    { start: 2 * H, end: 3 * H, price: 0.01 },
    { start: 3 * H, end: 4 * H, price: 0.01 },
  ];
  const best = findOptimalWindow(slots, { durationMs: 2 * H, powerKw: 11, earliest: 0 });
  assert.equal(best.start, 2 * H);
});

test('nächste Uhrzeit in Berlin', () => {
  const now = Date.UTC(2026, 11, 2, 17, 0); // 18:00 Berlin
  assert.equal(nextBerlinTime(now, '07:00'), Date.UTC(2026, 11, 3, 6, 0));
  assert.equal(nextBerlinTime(now, '20:30'), Date.UTC(2026, 11, 2, 19, 30));
});
