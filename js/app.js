import { energyNeeded, totalPricePerKwh, windowCost, findOptimalWindow, nextBerlinTime } from './optimizer.js';
import { loadPrices, demoPrices, startOfBerlinDay } from './prices.js';

const TZ = 'Europe/Berlin';
const STORAGE_KEY = 'solartanken.inputs.v2';
const PRICE_CACHE_KEY = 'solartanken.prices.v1';
const HINT_KEY = 'solartanken.installHint.closed';
const DEFAULTS = { socStart: 30, socTarget: 90, power: 11, capacity: 69, vehicle: '', basePrice: 20, loss: 10, deadline: '', vat: true, showTotal: false };

const $ = (id) => document.getElementById(id);
const els = {
  socStart: $('socStart'), socStartRange: $('socStartRange'),
  socTarget: $('socTarget'), socTargetRange: $('socTargetRange'),
  brand: $('brand'), model: $('model'), vehicleInfo: $('vehicleInfo'), capacityNote: $('capacityNote'),
  power: $('power'), capacity: $('capacity'), basePrice: $('basePrice'), loss: $('loss'),
  deadline: $('deadline'), vat: $('vat'), showTotal: $('showTotal'),
  message: $('message'), resultList: $('resultList'), source: $('source'), reload: $('reload'),
  rStart: $('rStart'), rEnd: $('rEnd'), rDuration: $('rDuration'), rCost: $('rCost'),
  rEnergy: $('rEnergy'), rAvg: $('rAvg'), rNow: $('rNow'),
  summaryBar: $('summaryBar'), sbStart: $('sbStart'), sbDuration: $('sbDuration'), sbCost: $('sbCost'),
};

let priceData = null; // { source, slots:[{start,end,market}], demo? }
let lastResult = null;
let chart = null;

// ---------- Formatierung ----------
const fmtTime = new Intl.DateTimeFormat('de-DE', { timeZone: TZ, hour: '2-digit', minute: '2-digit' });
const fmtWeekday = new Intl.DateTimeFormat('de-DE', { timeZone: TZ, weekday: 'short' });
const fmtDate = new Intl.DateTimeFormat('de-DE', { timeZone: TZ, weekday: 'short', day: '2-digit', month: '2-digit' });
const eur = new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR' });
const num = (v, d = 1) => v.toLocaleString('de-DE', { minimumFractionDigits: d, maximumFractionDigits: d });

function dayLabel(ms) {
  const diff = Math.round((startOfBerlinDay(ms) - startOfBerlinDay(Date.now())) / 86400000);
  if (diff === 0) return 'heute';
  if (diff === 1) return 'morgen';
  return fmtDate.format(ms);
}
const fmtWhen = (ms) => `${dayLabel(ms)}, ${fmtTime.format(ms)} Uhr`;
function fmtDuration(ms) {
  const totalMin = Math.round(ms / 60000);
  const h = Math.floor(totalMin / 60), m = totalMin % 60;
  return h ? `${h} h ${String(m).padStart(2, '0')} min` : `${m} min`;
}

// ---------- Eingaben ----------
function readInputs() {
  const n = (el, def) => { const v = parseFloat(String(el.value).replace(',', '.')); return Number.isFinite(v) ? v : def; };
  return {
    socStart: clamp(n(els.socStart, DEFAULTS.socStart), 0, 100),
    socTarget: clamp(n(els.socTarget, DEFAULTS.socTarget), 0, 100),
    power: clamp(n(els.power, DEFAULTS.power), 0.1, 1000),
    capacity: clamp(n(els.capacity, DEFAULTS.capacity), 1, 1000),
    basePrice: n(els.basePrice, DEFAULTS.basePrice),
    loss: clamp(n(els.loss, DEFAULTS.loss), 0, 50),
    deadline: els.deadline.value,
    vehicle: selectedCar() ? carKey(selectedCar()) : (cars.length ? '' : pendingVehicle),
    vat: els.vat.checked,
    showTotal: els.showTotal.checked,
  };
}
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

function restoreInputs() {
  let saved = {};
  try { saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}'); } catch { /* egal */ }
  const v = { ...DEFAULTS, ...saved };
  for (const k of ['socStart', 'socTarget', 'power', 'capacity', 'basePrice', 'loss', 'deadline']) els[k].value = v[k];
  els.vat.checked = !!v.vat;
  els.showTotal.checked = !!v.showTotal;
  els.socStartRange.value = v.socStart;
  els.socTargetRange.value = v.socTarget;
  pendingVehicle = v.vehicle || '';
}
function saveInputs(inp) {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(inp)); } catch { /* egal */ }
}

function linkRange(range, number) {
  range.addEventListener('input', () => { number.value = range.value; update(); });
  number.addEventListener('input', () => { range.value = number.value; update(); });
}

// ---------- Fahrzeugauswahl (Open EV Data) ----------
let cars = [];
let pendingVehicle = '';
const carKey = (c) => [c.b, c.m, c.v, c.y, c.kwh].join('|');
const carLabel = (c) => `${c.m}${c.v ? ' ' + c.v : ''}${c.y ? ' (' + c.y + ')' : ''} – ${num(c.kwh)} kWh`;
function selectedCar() {
  const i = els.model.value;
  return els.brand.value && i !== '' ? cars[Number(i)] : null;
}

function fillModels(brand) {
  els.model.replaceChildren(new Option('Modell wählen …', ''));
  cars.forEach((c, i) => { if (c.b === brand) els.model.append(new Option(carLabel(c), String(i))); });
  els.model.disabled = !brand;
}

function applyVehicle() {
  const car = selectedCar();
  els.capacity.disabled = !!car;
  els.capacityNote.hidden = !car;
  if (car) {
    els.capacity.value = car.kwh;
    const wb = readInputs().power;
    let txt = `Akku ${num(car.kwh)} kWh nutzbar`;
    if (car.ac) txt += ` · lädt an der Wallbox (AC) mit max. ${num(car.ac)} kW`;
    if (car.ac && car.ac < wb) txt += ` – gerechnet wird mit ${num(car.ac)} kW statt ${num(wb)} kW.`;
    els.vehicleInfo.textContent = txt;
  } else {
    els.vehicleInfo.textContent = els.brand.value
      ? 'Modell wählen – bis dahin gilt die eingetragene Akkukapazität.'
      : 'Marke und Modell wählen oder unten die Akkukapazität eintragen.';
  }
}

async function loadCars() {
  try {
    const res = await fetch('data/ev-models.json');
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    cars = (await res.json()).cars;
  } catch (e) {
    console.warn('Fahrzeugdaten:', e);
    els.vehicleInfo.textContent = 'Fahrzeugliste nicht verfügbar – bitte Akkukapazität eintragen.';
    els.brand.disabled = true;
    return;
  }
  for (const b of [...new Set(cars.map((c) => c.b))]) els.brand.append(new Option(b, b));
  // gespeicherte Auswahl wiederherstellen
  const idx = pendingVehicle ? cars.findIndex((c) => carKey(c) === pendingVehicle) : -1;
  if (idx >= 0) {
    els.brand.value = cars[idx].b;
    fillModels(cars[idx].b);
    els.model.value = String(idx);
  }
  applyVehicle();
  update();
}

// ---------- Berechnung ----------
function compute(inputs, now = Date.now()) {
  let inp = inputs;
  const out = { messages: [] };
  if (!priceData) return out;
  const slots = priceData.slots.map((s) => ({ ...s, price: totalPricePerKwh(s.market, inp.basePrice / 100, inp.vat) }));
  out.slots = slots;
  const horizonEnd = slots[slots.length - 1].end;

  if (priceData.demo) out.messages.push({ type: 'error', text: 'Achtung: Es werden Beispieldaten angezeigt, keine echten Börsenpreise.' });

  const tomorrowEnd = startOfBerlinDay(now) + 2 * 86400000 - 3600000; // tolerant ggü. Zeitumstellung
  if (horizonEnd < tomorrowEnd) {
    out.messages.push({ type: 'warn', text: `Die Preise für morgen sind noch nicht veröffentlicht (meist ab ca. 13 Uhr). Die Empfehlung berücksichtigt nur Preise bis ${fmtWhen(horizonEnd)}.` });
  }

  if (inp.socTarget <= inp.socStart) {
    out.messages.push({ type: 'info', text: 'Der Ziel-Ladezustand ist bereits erreicht – keine Ladung nötig.' });
    return out;
  }
  const { battKwh, gridKwh } = energyNeeded({ capacityKwh: inp.capacity, socStart: inp.socStart, socTarget: inp.socTarget, lossPct: inp.loss });
  const car = selectedCar();
  const power = car?.ac ? Math.min(inp.power, car.ac) : inp.power;
  const durationMs = Math.round((gridKwh / power) * 3600000);
  inp = { ...inp, power };
  out.battKwh = battKwh; out.gridKwh = gridKwh; out.durationMs = durationMs;

  let latest;
  if (inp.deadline) {
    latest = nextBerlinTime(now, inp.deadline);
    if (latest && latest > horizonEnd) {
      out.messages.push({ type: 'warn', text: `„Fertig bis“ (${fmtWhen(latest)}) liegt nach dem Ende der bekannten Preise – gerechnet wird bis ${fmtWhen(horizonEnd)}.` });
    }
  }

  const best = findOptimalWindow(slots, { durationMs, powerKw: inp.power, earliest: now, latest });
  if (!best) {
    const limit = Math.min(latest ?? Infinity, horizonEnd);
    out.messages.push({ type: 'error', text: `Die Ladedauer von ${fmtDuration(durationMs)} passt nicht in das verfügbare Zeitfenster bis ${fmtWhen(limit)}. ${latest ? 'Bitte „Fertig bis“ später wählen' : 'Bitte später erneut versuchen, wenn neue Preise vorliegen'} oder das Ladeziel verringern.` });
    return out;
  }
  out.best = best;
  out.nowCost = windowCost(slots, now, now + durationMs, inp.power);
  return out;
}

// ---------- Ausgabe ----------
function render(res) {
  els.message.hidden = !res.messages.length;
  els.message.className = 'message';
  els.message.replaceChildren();
  if (res.messages.length) {
    const worst = res.messages.some((m) => m.type === 'error') ? 'error' : res.messages.some((m) => m.type === 'warn') ? '' : 'info';
    if (worst) els.message.classList.add(worst);
    for (const m of res.messages) { const p = document.createElement('div'); p.textContent = m.text; els.message.append(p); }
  }

  if (res.best) {
    const b = res.best;
    els.resultList.hidden = false;
    els.rStart.textContent = fmtWhen(b.start);
    els.rEnd.textContent = fmtWhen(b.end);
    els.rDuration.textContent = fmtDuration(res.durationMs);
    els.rCost.textContent = eur.format(b.cost);
    els.rEnergy.textContent = `${num(res.gridKwh)} kWh`;
    els.rAvg.textContent = `${num((b.cost / res.gridKwh) * 100)} ct/kWh`;
    els.sbStart.textContent = `${dayLabel(b.start) === 'heute' ? '' : dayLabel(b.start) + ' '}${fmtTime.format(b.start)}`;
    els.sbDuration.textContent = fmtDuration(res.durationMs);
    els.sbCost.textContent = eur.format(b.cost);
    if (res.nowCost != null) {
      const save = res.nowCost - b.cost;
      els.rNow.innerHTML = '';
      els.rNow.append(eur.format(res.nowCost));
      if (save > 0.005) {
        const s = document.createElement('span'); s.className = 'save'; s.textContent = `Ersparnis ${eur.format(save)}`;
        els.rNow.append(s);
      }
    } else {
      els.rNow.textContent = '–';
    }
  } else {
    els.resultList.hidden = true;
  }
  els.summaryBar.hidden = !res.best;
  drawChart(res);
}

function cssVar(name) { return getComputedStyle(document.documentElement).getPropertyValue(name).trim(); }

// Pixelposition eines Zeitpunkts auf der Kategorie-Achse (Slot i belegt i-0.5 … i+0.5).
function timeToX(scale, slots, t) {
  let i = slots.findIndex((s) => t >= s.start && t < s.end);
  if (i < 0) i = t < slots[0].start ? 0 : slots.length - 1;
  const s = slots[i];
  const frac = clamp((t - s.start) / (s.end - s.start), 0, 1);
  const step = slots.length > 1 ? Math.abs(scale.getPixelForValue(1) - scale.getPixelForValue(0)) : scale.width;
  return scale.getPixelForValue(i) - step / 2 + frac * step;
}

const overlayPlugin = {
  id: 'overlay',
  beforeDatasetsDraw(c) {
    const st = c.$solartanken; if (!st?.best) return;
    const { ctx, chartArea: a, scales: { x } } = c;
    const x0 = timeToX(x, st.slots, st.best.start), x1 = timeToX(x, st.slots, st.best.end);
    ctx.save();
    ctx.fillStyle = cssVar('--accent-soft');
    ctx.fillRect(x0, a.top, x1 - x0, a.bottom - a.top);
    ctx.restore();
  },
  afterDatasetsDraw(c) {
    const st = c.$solartanken; if (!st) return;
    const { ctx, chartArea: a, scales: { x } } = c;
    ctx.save();
    // Tageswechsel
    ctx.strokeStyle = cssVar('--border'); ctx.lineWidth = 1; ctx.setLineDash([]);
    ctx.fillStyle = cssVar('--muted'); ctx.font = '11px system-ui, sans-serif';
    st.slots.forEach((s, i) => {
      if (i > 0 && startOfBerlinDay(s.start) === s.start) {
        const px = timeToX(x, st.slots, s.start);
        ctx.beginPath(); ctx.moveTo(px, a.top); ctx.lineTo(px, a.bottom); ctx.stroke();
        ctx.fillText(fmtDate.format(s.start), px + 4, a.top + 11);
      }
    });
    // Jetzt-Linie
    const now = Date.now();
    if (now >= st.slots[0].start && now <= st.slots[st.slots.length - 1].end) {
      const px = timeToX(x, st.slots, now);
      ctx.strokeStyle = cssVar('--text'); ctx.setLineDash([4, 3]);
      ctx.beginPath(); ctx.moveTo(px, a.top); ctx.lineTo(px, a.bottom); ctx.stroke();
      ctx.setLineDash([]); ctx.fillStyle = cssVar('--text');
      ctx.fillText('jetzt', px + 4, a.bottom - 6);
    }
    // Ladefenster-Grenzen
    if (st.best) {
      ctx.strokeStyle = cssVar('--best'); ctx.lineWidth = 2;
      for (const t of [st.best.start, st.best.end]) {
        const px = timeToX(x, st.slots, t);
        ctx.beginPath(); ctx.moveTo(px, a.top); ctx.lineTo(px, a.bottom); ctx.stroke();
      }
    }
    ctx.restore();
  },
};

function drawChart(res) {
  if (!res.slots || typeof Chart === 'undefined') return;
  const inp = readInputs();
  const slots = res.slots;
  const now = Date.now();
  const values = slots.map((s) => inp.showTotal ? s.price * 100 : s.market / 10); // ct/kWh
  const colors = slots.map((s) => {
    if (res.best && s.end > res.best.start && s.start < res.best.end) return cssVar('--best');
    if (s.end <= now) return cssVar('--bar-past');
    return cssVar('--bar');
  });
  const labels = slots.map((s) => fmtTime.format(s.start));
  const yTitle = inp.showTotal ? 'Endpreis inkl. Basispreis (ct/kWh)' : 'Börsenpreis (ct/kWh, netto)';

  Chart.defaults.color = cssVar('--muted');
  Chart.defaults.font.family = 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';

  if (!chart) {
    chart = new Chart($('chart'), {
      type: 'bar',
      data: { labels, datasets: [{ data: values, backgroundColor: colors, barPercentage: 1, categoryPercentage: 0.92, borderRadius: 1 }] },
      options: {
        responsive: true, maintainAspectRatio: false, animation: false,
        interaction: { mode: 'index', intersect: false },
        plugins: {
          legend: { display: false },
          tooltip: {
            callbacks: {
              title: (items) => {
                const s = chart.$solartanken.slots[items[0].dataIndex];
                return `${fmtWeekday.format(s.start)} ${fmtTime.format(s.start)}–${fmtTime.format(s.end)} Uhr`;
              },
              label: (item) => {
                const s = chart.$solartanken.slots[item.dataIndex];
                return [`Börsenpreis: ${num(s.market / 10, 2)} ct/kWh`, `Endpreis: ${num(s.price * 100, 2)} ct/kWh`];
              },
            },
          },
        },
        scales: {
          x: {
            grid: { display: false },
            ticks: {
              autoSkip: false, maxRotation: 0,
              callback(val, idx) {
                const s = chart?.$solartanken?.slots[idx]; if (!s) return '';
                const step = chart.width < 600 ? 6 : 3; // alle 3 bzw. 6 Stunden beschriften
                const [h, m] = fmtTime.format(s.start).split(':').map(Number);
                return m === 0 && h % step === 0 ? `${h}` : '';
              },
            },
          },
          y: { title: { display: true, text: yTitle }, grid: { color: cssVar('--border') }, ticks: { callback: (v) => num(v, 0) } },
        },
      },
      plugins: [overlayPlugin],
    });
  }
  chart.$solartanken = { slots, best: res.best };
  chart.data.labels = labels;
  chart.data.datasets[0].data = values;
  chart.data.datasets[0].backgroundColor = colors;
  chart.options.scales.y.title.text = yTitle;
  chart.options.scales.y.grid.color = cssVar('--border');
  chart.update();
}

// ---------- Ablauf ----------
function update() {
  const inp = readInputs();
  saveInputs(inp);
  lastResult = compute(inp);
  if (priceData) render(lastResult);
}

async function refreshPrices() {
  els.source.textContent = 'Lade aktuelle Börsenpreise …';
  els.reload.disabled = true;
  try {
    priceData = await loadPrices();
    try { localStorage.setItem(PRICE_CACHE_KEY, JSON.stringify(priceData)); } catch { /* egal */ }
    els.source.textContent = `Quelle: ${priceData.source} · Stand ${fmtTime.format(Date.now())} Uhr · Preise bis ${fmtWhen(priceData.slots[priceData.slots.length - 1].end)}`;
    update();
  } catch (e) {
    console.error(e);
    els.source.textContent = '';
    if (!priceData || priceData.demo) {
      const cached = cachedPrices();
      if (cached) {
        priceData = cached;
        update();
        els.source.textContent = `Offline – zuletzt geladene Preise (${priceData.source}) bis ${fmtWhen(priceData.slots[priceData.slots.length - 1].end)}`;
        return;
      }
      els.resultList.hidden = true;
      els.message.hidden = false;
      els.message.className = 'message error';
      els.message.replaceChildren();
      const p = document.createElement('div');
      p.textContent = `Die Börsenpreise konnten nicht geladen werden (${e.message}).`;
      const btn = document.createElement('button');
      btn.type = 'button'; btn.className = 'btn'; btn.textContent = 'Mit Beispieldaten ausprobieren';
      btn.addEventListener('click', () => {
        priceData = demoPrices();
        els.source.textContent = `Quelle: ${priceData.source}`;
        update();
      });
      els.message.append(p, btn);
    } else {
      els.source.textContent += ' · Aktualisierung fehlgeschlagen';
    }
  } finally {
    els.reload.disabled = false;
  }
}

function cachedPrices() {
  try {
    const c = JSON.parse(localStorage.getItem(PRICE_CACHE_KEY) || 'null');
    if (c?.slots?.length && c.slots[c.slots.length - 1].end > Date.now() + 15 * 60000) return c;
  } catch { /* egal */ }
  return null;
}

// ---------- iPhone/iPad: App-Verhalten ----------
function setupAppShell() {
  // Offline-Fähigkeit und Installierbarkeit
  if ('serviceWorker' in navigator && location.protocol !== 'file:') {
    navigator.serviceWorker.register('sw.js').catch((e) => console.warn('Service Worker:', e));
  }

  // Installationshinweis nur in Safari auf iPhone/iPad, wenn nicht schon als App geöffnet
  const ua = navigator.userAgent;
  const isIOS = /iPhone|iPad|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const standalone = window.navigator.standalone === true || window.matchMedia('(display-mode: standalone)').matches;
  let closed = false;
  try { closed = localStorage.getItem(HINT_KEY) === '1'; } catch { /* egal */ }
  if (isIOS && !standalone && !closed) {
    $('installHint').hidden = false;
    $('installClose').addEventListener('click', () => {
      $('installHint').hidden = true;
      try { localStorage.setItem(HINT_KEY, '1'); } catch { /* egal */ }
    });
  }

  // Kompakte Leiste einblenden, wenn die Empfehlung aus dem Bild scrollt
  if ('IntersectionObserver' in window) {
    new IntersectionObserver(([entry]) => {
      els.summaryBar.classList.toggle('show', !entry.isIntersecting && entry.boundingClientRect.top < 0);
    }).observe(els.resultList);
  }

  // Beim Zurückkehren in die App (iOS friert Hintergrund-Tabs ein) sofort aktualisieren
  let hiddenAt = 0;
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { hiddenAt = Date.now(); return; }
    if (Date.now() - hiddenAt > 10 * 60 * 1000) refreshPrices();
    else if (priceData) update();
  });
}

function init() {
  setupAppShell();
  restoreInputs();
  linkRange(els.socStartRange, els.socStart);
  linkRange(els.socTargetRange, els.socTarget);
  for (const k of ['capacity', 'basePrice', 'loss', 'deadline']) els[k].addEventListener('input', update);
  els.power.addEventListener('input', () => { applyVehicle(); update(); });
  els.brand.addEventListener('change', () => { fillModels(els.brand.value); applyVehicle(); update(); });
  els.model.addEventListener('change', () => { applyVehicle(); update(); });
  loadCars();
  for (const k of ['vat', 'showTotal']) els[k].addEventListener('change', update);
  els.reload.addEventListener('click', refreshPrices);
  window.matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change', () => { if (priceData) render(lastResult); });

  refreshPrices();
  setInterval(() => { if (priceData) update(); }, 60 * 1000); // "jetzt" wandert weiter
  setInterval(refreshPrices, 30 * 60 * 1000); // neue Preise (z. B. morgen ab ~13 Uhr)
}

init();
