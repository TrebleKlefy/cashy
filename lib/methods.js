/**
 * methods.js — a multi-algorithm prediction engine with an honest noise filter.
 *
 * Implements several predictors (incl. an online-trained softmax ML ensemble) and,
 * crucially, a walk-forward backtest that reports each method's hit@K and z-score
 * vs random. The z-score is the point: it shows which methods are real signal
 * (z > 1.96) and which are noise (so far: all of them — Cash Pot is random).
 *
 * Built from the same scratch experiment that scored 2/5 on a single day — but the
 * backtest reveals that single-day score for the luck it is.
 */
const SLOTS = ['EarlyBird', 'Morning', 'Midday', 'MidAfternoon', 'DriveTime', 'Evening'];
const SIDX = Object.fromEntries(SLOTS.map((s, i) => [s, i]));
const NUMS = Array.from({ length: 36 }, (_, i) => i + 1);
const MAXN = 36;
const dow = (d) => { const [y, m, dd] = d.split('-').map(Number); return new Date(Date.UTC(y, m - 1, dd)).getUTCDay(); };

const METHODS = [
  { id: 'dowSlot',    label: 'Day-of-week (per draw-time)' },
  { id: 'globalSlot', label: 'Overall frequency (per draw-time)' },
  { id: 'recency',    label: 'Recency / hot (decayed)' },
  { id: 'markov',     label: 'Markov (follows last number)' },
  { id: 'gap',        label: 'Overdue / gap' },
  { id: 'cooc',       label: 'Co-occurrence (uses earlier draws today)' },
  { id: 'ml',         label: 'ML softmax ensemble' },
  { id: 'ensemble',   label: 'Combined rank ensemble' },
  { id: 'scamp',      label: 'Scamp Chances (consensus of all)' },
];

let cache = { seq: [], mlW: new Float64Array(5), grid: null };

// ---- running stats -----------------------------------------------------------
function makeStats() {
  const S = { slotCnt: {}, slotTot: {}, dowCnt: {}, dowTot: {}, rec: {}, lastPos: {}, seqLen: {},
    global: new Float64Array(MAXN + 1), gtot: 0, trans: {}, transTot: {}, prev: null,
    pair: Array.from({ length: MAXN + 1 }, () => new Float64Array(MAXN + 1)) };
  for (const s of SLOTS) {
    S.slotCnt[s] = new Float64Array(MAXN + 1); S.slotTot[s] = 0;
    S.rec[s] = new Float64Array(MAXN + 1); S.lastPos[s] = {}; S.seqLen[s] = 0;
    S.dowCnt[s] = []; S.dowTot[s] = [];
    for (let w = 0; w < 7; w++) { S.dowCnt[s][w] = new Float64Array(MAXN + 1); S.dowTot[s][w] = 0; }
  }
  return S;
}
function fold(S, d) {
  const s = d.slot, w = d.w, a = d.n;
  S.rec[s][a] += 1; for (let n = 1; n <= MAXN; n++) S.rec[s][n] *= 0.99;
  S.slotCnt[s][a]++; S.slotTot[s]++; S.dowCnt[s][w][a]++; S.dowTot[s][w]++; S.global[a]++; S.gtot++;
  S.lastPos[s][a] = S.seqLen[s]; S.seqLen[s]++;
  if (S.prev != null) { if (!S.trans[S.prev]) { S.trans[S.prev] = new Float64Array(MAXN + 1); S.transTot[S.prev] = 0; } S.trans[S.prev][a]++; S.transTot[S.prev]++; }
  S.prev = a;
}
function endDay(S, nums) { for (let i = 0; i < nums.length; i++) for (let j = 0; j < nums.length; j++) if (i !== j) S.pair[nums[i]][nums[j]]++; }

function feats(S, s, w, n) {
  const a = (S.slotCnt[s][n] + 1) / (S.slotTot[s] + 36);
  const b = (S.dowCnt[s][w][n] + 1) / (S.dowTot[s][w] + 36);
  let recSum = 0; for (const m of NUMS) recSum += S.rec[s][m];
  const c = (S.rec[s][n] + 1e-6) / (recSum + 1e-6 * 36);
  const cnt = S.slotCnt[s][n], expGap = cnt > 0 ? S.slotTot[s] / cnt : S.slotTot[s];
  const curGap = S.lastPos[s][n] == null ? S.slotTot[s] : (S.seqLen[s] - S.lastPos[s][n]);
  const d = Math.min(3, curGap / (expGap || 1)) / 3;
  const e = (S.global[n] + 1) / (S.gtot + 36);
  return [36 * a, 36 * b, 36 * c, d, 36 * e];
}

const rankBy = (f) => NUMS.map((n) => [n, f(n)]).sort((p, q) => q[1] - p[1] || p[0] - q[0]).map((x) => x[0]);
function rank(method, S, slot, w, ctx, W) {
  switch (method) {
    case 'globalSlot': return rankBy((n) => S.slotCnt[slot][n]);
    case 'recency':    return rankBy((n) => S.rec[slot][n]);
    case 'markov': {
      const prev = ctx.length ? ctx[ctx.length - 1] : S.prev;
      const T = prev != null ? S.trans[prev] : null; return rankBy((n) => (T ? T[n] : 0));
    }
    case 'gap': return rankBy((n) => { const c = S.slotCnt[slot][n], eg = c > 0 ? S.slotTot[slot] / c : S.slotTot[slot];
      const cg = S.lastPos[slot][n] == null ? S.slotTot[slot] : (S.seqLen[slot] - S.lastPos[slot][n]); return Math.min(3, cg / (eg || 1)); });
    case 'cooc': if (!ctx.length) return rankBy((n) => S.slotCnt[slot][n]);
      return rankBy((n) => { let v = 0; for (const c of ctx) v += S.pair[c][n]; return v; });
    case 'ml': { const F = {}; for (const n of NUMS) F[n] = feats(S, slot, w, n);
      return rankBy((n) => { let z = 0; for (let k = 0; k < 5; k++) z += W[k] * F[n][k]; return z; }); }
    case 'ensemble': {
      const lists = ['globalSlot', 'dowSlot', 'recency', 'markov', 'gap'].map((m) => rank(m, S, slot, w, ctx, W));
      const rk = {}; for (const L of lists) L.forEach((n, i) => { rk[n] = (rk[n] || 0) + i; });
      return rankBy((n) => -rk[n]);
    }
    case 'scamp': {
      // Scamp Chances — pools EVERY other method by weighted consensus vote (a number in a
      // method's top-12 scores 12-position points, summed across methods).
      // NOTE: backtesting proves this does NOT beat random — combining the methods actually
      // does slightly WORSE, because consensus concentrates on the "popular" numbers (which
      // are no more likely) and buries the lone-wolf picks that occasionally win. Kept as a
      // selectable method so the noise-filter backtest shows this honestly.
      const base = ['dowSlot', 'globalSlot', 'recency', 'markov', 'gap', 'cooc', 'ml'];
      const TOP = 12;
      const score = {}; for (const n of NUMS) score[n] = 0;
      for (const mth of base) {
        const r = rank(mth, S, slot, w, ctx, W);
        for (let i = 0; i < Math.min(TOP, r.length); i++) score[r[i]] += (TOP - i);
      }
      return rankBy((n) => score[n]);
    }
    case 'dowSlot':
    default: return rankBy((n) => S.dowCnt[slot][w][n]);
  }
}

// ---- public: (re)build sequence + train ML ----------------------------------
function seqFromGrid(grid) {
  const out = [];
  for (const date of Object.keys(grid.actuals).sort())
    for (const slot of grid.slots) { const n = grid.actuals[date][slot]; if (n != null) out.push({ date, slot, n, w: dow(date) }); }
  return out;
}
function trainML(seq) {
  const W = new Float64Array(5), LR = 0.05, S = makeStats();
  let curDay = null, dayNums = [];
  for (const d of seq) {
    if (curDay && d.date !== curDay) { endDay(S, [...new Set(dayNums)]); dayNums = []; }
    curDay = d.date;
    const F = {}; let mx = -1e9; const sc = {};
    for (const n of NUMS) { F[n] = feats(S, d.slot, d.w, n); let z = 0; for (let k = 0; k < 5; k++) z += W[k] * F[n][k]; sc[n] = z; if (z > mx) mx = z; }
    let Z = 0; for (const n of NUMS) { sc[n] = Math.exp(sc[n] - mx); Z += sc[n]; }
    const g = new Float64Array(5);
    for (const n of NUMS) { const p = sc[n] / Z; for (let k = 0; k < 5; k++) g[k] -= p * F[n][k]; }
    for (let k = 0; k < 5; k++) { g[k] += F[d.n][k]; W[k] += LR * g[k]; }
    fold(S, d); dayNums.push(d.n);
  }
  return W;
}
function init(grid) { cache.grid = grid; cache.seq = seqFromGrid(grid); cache.mlW = trainML(cache.seq); return cache.mlW; }
function list() { return METHODS; }
function mlWeights() { return [...cache.mlW]; }

// build stats from every draw strictly before `date`
function statsBefore(date) {
  const S = makeStats(); let curDay = null, dayNums = [];
  for (const d of cache.seq) {
    if (d.date >= date) break;
    if (curDay && d.date !== curDay) { endDay(S, [...new Set(dayNums)]); dayNums = []; }
    curDay = d.date; fold(S, d); dayNums.push(d.n);
  }
  if (dayNums.length) endDay(S, [...new Set(dayNums)]);
  return S;
}

// predict one date with one method (uses earlier same-day actuals as context)
function predict(grid, date, method = 'dowSlot', k = 5) {
  const S = statsBefore(date), w = dow(date), act = grid.actuals[date] || {};
  const ctx = [], slots = [];
  for (const slot of SLOTS) {
    const picks = rank(method, S, slot, w, ctx, cache.mlW).slice(0, k);
    const a = act[slot] != null ? act[slot] : null;
    slots.push({ slot, picks, actual: a, hit: a != null ? picks.includes(a) : null });
    if (a != null) ctx.push(a);
  }
  const scored = slots.filter((s) => s.actual != null);
  return { date, weekday: w, weekdayName: grid.dowNames[w], method, k, slots,
    matched: scored.filter((s) => s.hit).length, scored: scored.length,
    randomExpectation: +(k / 36 * scored.length).toFixed(2) };
}

// walk-forward backtest of every method -> hit@K + z (the noise filter)
function compare(grid, k = 5, warmupDays = 300) {
  const seq = cache.seq;
  const S = makeStats();
  const res = {}; for (const m of METHODS) res[m.id] = { hit: 0, n: 0 };
  // group into days
  const byDay = []; let cur = null;
  for (const d of seq) { if (!cur || cur.date !== d.date) { cur = { date: d.date, w: d.w, draws: [] }; byDay.push(cur); } cur.draws.push(d); }
  let dayi = 0;
  for (const day of byDay) {
    const ctx = [];
    for (const d of day.draws) {
      if (dayi >= warmupDays) {
        for (const m of METHODS) { const top = rank(m.id, S, d.slot, day.w, ctx, cache.mlW).slice(0, k);
          if (top.includes(d.n)) res[m.id].hit++; res[m.id].n++; }
      }
      fold(S, d); ctx.push(d.n);
    }
    endDay(S, [...new Set(day.draws.map((x) => x.n))]);
    dayi++;
  }
  const chance = k / 36;
  const rows = METHODS.map((m) => {
    const v = res[m.id], rate = v.n ? v.hit / v.n : 0;
    const z = v.n ? (rate - chance) / Math.sqrt(chance * (1 - chance) / v.n) : 0;
    return { id: m.id, label: m.label, hitRate: +(rate).toFixed(4), z: +z.toFixed(2) };
  }).sort((a, b) => b.z - a.z);
  return { k, predictions: res[METHODS[0].id].n, randomBaseline: +chance.toFixed(4), rows };
}

module.exports = { init, list, predict, compare, mlWeights, METHODS };
