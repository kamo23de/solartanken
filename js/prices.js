// Laden der Day-Ahead-Preise (EPEX Spot, Gebotszone DE-LU).
// Ergebnis: { source, slots: [{ start, end, market }] } mit market in €/MWh.

const TIMEOUT_MS = 12000;

async function getJson(url) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(url, { signal: ctrl.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

function berlinDate(ms) {
  // YYYY-MM-DD in Europe/Berlin
  return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Berlin' }).format(ms);
}

/** Energy-Charts (Fraunhofer ISE) – liefert seit Okt. 2025 15-Minuten-Werte. */
async function fromEnergyCharts(from, to) {
  const url = `https://api.energy-charts.info/price?bzn=DE-LU&start=${berlinDate(from)}&end=${berlinDate(to)}`;
  const data = await getJson(url);
  const ts = data.unix_seconds || [];
  const pr = data.price || [];
  if (!ts.length) throw new Error('keine Daten');
  const step = ts.length > 1 ? ts[1] - ts[0] : 3600;
  const slots = [];
  for (let i = 0; i < ts.length; i++) {
    if (pr[i] === null || pr[i] === undefined || Number.isNaN(pr[i])) continue;
    const start = ts[i] * 1000;
    const next = i + 1 < ts.length ? ts[i + 1] : ts[i] + step;
    slots.push({ start, end: next * 1000, market: Number(pr[i]) });
  }
  return { source: 'Energy-Charts (Fraunhofer ISE)', slots };
}

/** aWATTar Deutschland – Ersatzquelle. */
async function fromAwattar(from, to) {
  const url = `https://api.awattar.de/v1/marketdata?start=${from}&end=${to}`;
  const data = await getJson(url);
  const slots = (data.data || []).map((d) => ({
    start: d.start_timestamp,
    end: d.end_timestamp,
    market: Number(d.marketprice), // Eur/MWh
  }));
  if (!slots.length) throw new Error('keine Daten');
  return { source: 'aWATTar', slots };
}

/**
 * Lädt Preise von heute 00:00 bis übermorgen 00:00 (Berlin). Morgen ist erst ab
 * ca. 13 Uhr verfügbar – vorher enthält das Ergebnis nur den heutigen Tag.
 */
export async function loadPrices(now = Date.now()) {
  const from = now - 24 * 3600 * 1000; // großzügig, wird unten gefiltert
  const to = now + 2 * 24 * 3600 * 1000;
  const todayStart = startOfBerlinDay(now);
  const errors = [];
  for (const src of [fromEnergyCharts, fromAwattar]) {
    try {
      const r = await src(from, to);
      r.slots = r.slots
        .filter((s) => s.end > todayStart)
        .sort((a, b) => a.start - b.start);
      if (r.slots.length && r.slots[r.slots.length - 1].end > now) return r;
      errors.push(`${r.source}: keine aktuellen Daten`);
    } catch (e) {
      errors.push(`${src === fromAwattar ? 'aWATTar' : 'Energy-Charts'}: ${e.message}`);
    }
  }
  throw new Error(errors.join(' · '));
}

/** Beginn des Kalendertages in Europe/Berlin (ms). */
export function startOfBerlinDay(ms) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/Berlin', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
  }).formatToParts(ms);
  const get = (t) => Number(parts.find((p) => p.type === t).value);
  const sinceMidnight = ((get('hour') * 60 + get('minute')) * 60 + get('second')) * 1000 + (ms % 1000);
  return ms - sinceMidnight;
}

/** Beispieldaten (typischer Wintertag), falls keine Quelle erreichbar ist. */
export function demoPrices(now = Date.now()) {
  const start = startOfBerlinDay(now);
  const slots = [];
  const step = 15 * 60 * 1000;
  for (let t = start; t < start + 2 * 24 * 3600 * 1000; t += step) {
    const h = ((t - start) / 3600000) % 24;
    const day = Math.floor((t - start) / 86400000);
    const base = 95 + 45 * Math.cos(((h - 19) / 24) * 2 * Math.PI) + 25 * Math.cos(((h - 8) / 12) * 2 * Math.PI);
    const night = h >= 1 && h < 5 ? -35 : 0;
    const noon = h >= 11 && h < 15 ? -40 - day * 20 : 0;
    const noise = 6 * Math.sin(t / 1.3e6);
    slots.push({ start: t, end: t + step, market: Math.round((base + night + noon + noise) * 100) / 100 });
  }
  return { source: 'Beispieldaten (keine Live-Preise!)', slots, demo: true };
}
