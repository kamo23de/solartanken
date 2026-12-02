// Reine Rechenlogik – ohne DOM, damit sie im Browser und in Node-Tests läuft.

const HOUR_MS = 3600 * 1000;

/**
 * Energiebedarf für die Ladung.
 * @returns {{battKwh:number, gridKwh:number}} Energie in den Akku bzw. aus dem Netz
 */
export function energyNeeded({ capacityKwh, socStart, socTarget, lossPct = 0 }) {
  const battKwh = (capacityKwh * Math.max(0, socTarget - socStart)) / 100;
  const eff = 1 - Math.min(Math.max(lossPct, 0), 90) / 100;
  return { battKwh, gridKwh: battKwh / eff };
}

/** Endpreis in €/kWh aus Börsenpreis (€/MWh) und Basispreis (€/kWh). */
export function totalPricePerKwh(marketEurMWh, basePriceEurKwh, vatOnMarket = true) {
  const market = marketEurMWh / 1000;
  return basePriceEurKwh + (vatOnMarket ? market * 1.19 : market);
}

/**
 * Kosten eines Ladefensters [start, end) bei konstanter Leistung.
 * slots: [{start, end, price}] mit price in €/kWh, Zeiten in ms.
 * Gibt null zurück, wenn das Fenster nicht vollständig durch Preise abgedeckt ist.
 */
export function windowCost(slots, start, end, powerKw) {
  let cost = 0;
  let covered = 0;
  for (const s of slots) {
    if (s.end <= start) continue;
    if (s.start >= end) break;
    const overlap = Math.min(s.end, end) - Math.max(s.start, start);
    if (overlap <= 0) continue;
    covered += overlap;
    cost += (overlap / HOUR_MS) * powerKw * s.price;
  }
  if (covered < end - start - 1000) return null; // Lücke in den Preisdaten
  return cost;
}

/**
 * Findet das zusammenhängende Ladefenster mit den geringsten Gesamtkosten.
 * Da der Preis stückweise konstant ist, liegt das Optimum immer dort, wo
 * Start oder Ende auf eine Slot-Grenze (oder auf earliest/latest) fällt.
 *
 * @param {Array<{start:number,end:number,price:number}>} slots sortiert
 * @param {{durationMs:number, powerKw:number, earliest:number, latest?:number}} opts
 * @returns {{start:number,end:number,cost:number}|null}
 */
export function findOptimalWindow(slots, { durationMs, powerKw, earliest, latest }) {
  if (!slots.length || durationMs <= 0) return null;
  const horizonEnd = slots[slots.length - 1].end;
  const limit = Math.min(latest ?? Infinity, horizonEnd);
  const from = Math.max(earliest, slots[0].start);
  if (from + durationMs > limit) return null;

  const candidates = new Set([from, limit - durationMs]);
  for (const s of slots) {
    for (const b of [s.start, s.end]) {
      candidates.add(b);
      candidates.add(b - durationMs);
    }
  }

  let best = null;
  for (const start of [...candidates].sort((a, b) => a - b)) {
    if (start < from || start + durationMs > limit) continue;
    const cost = windowCost(slots, start, start + durationMs, powerKw);
    if (cost === null) continue;
    // Bei (nahezu) gleichen Kosten gewinnt der frühere Start.
    if (!best || cost < best.cost - 1e-9) best = { start, end: start + durationMs, cost };
  }
  return best;
}

/** Nächster Zeitpunkt (ms) nach `now`, an dem die Uhr hh:mm in Europe/Berlin zeigt. */
export function nextBerlinTime(now, hhmm, tz = 'Europe/Berlin') {
  const [h, m] = hhmm.split(':').map(Number);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return null;
  // Minutenweise vorwärts suchen ist robust gegenüber Zeitumstellung (max. 2 Tage).
  const fmt = new Intl.DateTimeFormat('de-DE', { timeZone: tz, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  let t = Math.ceil((now + 1) / 60000) * 60000;
  const stop = t + 2 * 24 * HOUR_MS;
  for (; t < stop; t += 60000) {
    const [hh, mm] = fmt.format(t).split(':').map(Number);
    if (hh === h && mm === m) return t;
  }
  return null;
}
