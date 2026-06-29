/**
 * grid.js — turn raw API draw records into the CASHPOT stats object the UI uses.
 * (Same shape buildGrid.js produced in the parent project.)
 */
const SLOTS = ['EarlyBird', 'Morning', 'Midday', 'MidAfternoon', 'DriveTime', 'Evening'];
const NMIN = 1, NMAX = 36;
const NUMBERS = Array.from({ length: NMAX - NMIN + 1 }, (_, i) => i + NMIN);

function canonSlot(raw) {
  const t = String(raw).toLowerCase().replace(/\s+/g, ' ').trim();
  if (t.startsWith('early')) return 'EarlyBird';
  if (t.startsWith('morning')) return 'Morning';
  if (t.startsWith('midday')) return 'Midday';
  if (t.startsWith('mid afternoon') || t.startsWith('mid-afternoon') || t.startsWith('midafternoon')) return 'MidAfternoon';
  if (t.startsWith('drive')) return 'DriveTime';
  if (t.startsWith('evening')) return 'Evening';
  return null;
}
const num = (x) => { const n = parseInt(String(x).split(',')[0].trim(), 10); return n >= NMIN && n <= NMAX ? n : null; };
const drawId = (x) => { const n = parseInt(String(x).replace('#', '').trim(), 10); return Number.isFinite(n) ? n : null; };
const dow = (d) => { const [y, m, dd] = d.split('-').map(Number); return new Date(Date.UTC(y, m - 1, dd)).getUTCDay(); };

// normalise the new-format array ([{ <Period>: { drawNumber, winNumber, drawDate } }]) -> records
function normalise(raw) {
  const recs = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue;
    const period = Object.keys(entry)[0];
    const slot = canonSlot(period);
    const d = entry[period];
    if (!d) continue;
    const n = num(d.winNumber), id = drawId(d.drawNumber);
    if (slot && n && d.drawDate) {
      // additive: carry the ball colours alongside the (unchanged) number fields
      const mega = d.megaBall === '1' ? 'gold' : d.megaBall === '0' ? 'white' : null;
      const monsta = (d.monstaBall === '0' || d.monstaBall === '1') ? +d.monstaBall : null;
      recs.push({ id, date: d.drawDate, slot, n, mega, monsta });
    }
  }
  // dedupe by date+slot (the true unique key — one draw per slot per day; robust to
  // bad/duplicate draw numbers from any source). First record for a slot/day wins.
  const seen = new Map();
  for (const r of recs) { const k = `${r.date}|${r.slot}`; if (!seen.has(k)) seen.set(k, r); }
  return [...seen.values()].sort((a, b) => a.date.localeCompare(b.date));
}

function buildGridData(raw) {
  const all = normalise(raw);
  const dowGrid = {}, dowSlotGrid = {}, actuals = {};
  for (let w = 0; w < 7; w++) { dowGrid[w] = {}; for (const n of NUMBERS) dowGrid[w][n] = 0; }
  for (const s of SLOTS) { dowSlotGrid[s] = {}; for (let w = 0; w < 7; w++) { dowSlotGrid[s][w] = {}; for (const n of NUMBERS) dowSlotGrid[s][w][n] = 0; } }

  // additive colour grids (kept entirely separate from the number grids above)
  const megaGrid = {}, monstaGrid = {}, colorActuals = {};
  for (const s of SLOTS) {
    megaGrid[s] = {}; monstaGrid[s] = {};
    for (let w = 0; w < 7; w++) { megaGrid[s][w] = { white: 0, gold: 0 }; monstaGrid[s][w] = { 0: 0, 1: 0 }; }
  }
  const megaTotal = { white: 0, gold: 0 }, monstaTotal = { 0: 0, 1: 0 };

  for (const r of all) {
    const w = dow(r.date);
    dowGrid[w][r.n]++;
    dowSlotGrid[r.slot][w][r.n]++;
    (actuals[r.date] = actuals[r.date] || {})[r.slot] = r.n;

    // colours
    if (r.mega) { megaGrid[r.slot][w][r.mega]++; megaTotal[r.mega]++; }
    if (r.monsta != null) { monstaGrid[r.slot][w][r.monsta]++; monstaTotal[r.monsta]++; }
    if (r.mega != null || r.monsta != null) {
      (colorActuals[r.date] = colorActuals[r.date] || {})[r.slot] = { mega: r.mega, monsta: r.monsta };
    }
  }

  return {
    meta: { from: all.length ? all[0].date : null, to: all.length ? all[all.length - 1].date : null,
            totalDraws: all.length, numbers: [NMIN, NMAX] },
    slots: SLOTS, dowNames: ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'],
    numbers: NUMBERS, dowGrid, dowSlotGrid, actuals,
    megaGrid, monstaGrid, colorActuals,
    colorInfo: {
      mega: { values: ['white', 'gold'], total: megaTotal,
        note: 'Mega Ball is white or gold; white is ~2x more common, so it is the only genuinely predictable colour.' },
      monsta: { values: [0, 1], total: monstaTotal,
        note: 'Monsta Ball is roughly 50/50, so its prediction is near a coin-flip.' },
    },
  };
}

module.exports = { buildGridData, SLOTS, NUMBERS, canonSlot };
