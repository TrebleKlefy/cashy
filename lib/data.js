/**
 * data.js — owns the dataset: load from disk, pull fresh draws from the API,
 * merge/dedupe, persist, and keep the built grid in memory for fast serving.
 */
const fs = require('fs');
const path = require('path');
const { buildGridData } = require('./grid');
const backup = require('./backup');
const cpj = require('./cashpotjamaica');

const ROOT = path.join(__dirname, '..');
const DATA_FILE = path.join(ROOT, 'data', 'cashpot_history.json');
const TOKEN_FILE = path.join(ROOT, 'token.json');
const GAME_ID = '1'; // Cash Pot

const state = { records: [], grid: null, lastUpdate: null, lastResult: null };

const pad = (n) => String(n).padStart(2, '0');
function todayISO() { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; }
function minus(iso, days) { const [y, m, d] = iso.split('-').map(Number); const t = new Date(Date.UTC(y, m - 1, d)); t.setUTCDate(t.getUTCDate() - days); return t.toISOString().slice(0, 10); }
function token() { return JSON.parse(fs.readFileSync(TOKEN_FILE, 'utf8')).key; }

function load() {
  const raw = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
  state.records = raw;
  state.grid = buildGridData(raw);
  return state.grid;
}

async function pull(from, to, { timeoutMs = 15000 } = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  let res;
  try {
    res = await fetch(`https://test-results.supremeventures.com/public/game/${GAME_ID}/from/${from}/to/${to}`, {
      headers: { Authorization: 'Bearer ' + token(), Accept: 'application/json, text/plain, */*',
                 Origin: 'https://supremeventures.com', Referer: 'https://supremeventures.com/' },
      signal: ctrl.signal,
    });
  } catch (err) {
    // network-level failure (host down, TLS reset, timeout/abort) — NOT an auth problem
    const e = new Error(err.name === 'AbortError' ? `request timed out after ${timeoutMs}ms` : `network error: ${err.message}`);
    e.network = true; throw e;
  } finally { clearTimeout(timer); }
  if (!res.ok) { const e = new Error(`API responded ${res.status}`); e.status = res.status; throw e; }
  return res.json();
}

// pull the trailing window, merge new draws, persist + rebuild grid.
// Tries sources in priority order until one succeeds:
//   1. cashpotjamaica.com  (Supabase API — primary; clean, no token, date-filtered)
//   2. cashpotresults.info (HTML scrape — backup)
//   3. SVL test-results API (bearer token — last resort, authoritative numbers)
async function update({ days = 10, to = todayISO() } = {}) {
  const from = minus(to, days);
  const SOURCES = [
    { name: 'cashpotjamaica', fn: () => cpj.fetchRange(from, to) },
    { name: 'cashpotresults', fn: () => backup.fetchBackup() },
    { name: 'svl',            fn: () => pull(from, to) },
  ];
  let fresh = null, source = null;
  const errors = [];
  for (const s of SOURCES) {
    try { fresh = await s.fn(); source = s.name; break; }
    catch (e) { errors.push(`${s.name}: ${e.message}`); }
  }
  if (!fresh) {
    const result = { ok: false, at: new Date().toISOString(), error: errors.join(' | '),
      kind: 'all-sources-failed', hint: 'All three result sources failed. Likely a network/VPN issue your side, or a broad outage. Try again later; the scheduled refresh will recover automatically.' };
    state.lastResult = result; console.error('[update] all sources failed:', result.error); return result;
  }

  const result = mergeRecords(fresh, source);
  result.window = `${from}..${to}`;
  if (errors.length) result.fellBackFrom = errors;   // which higher-priority sources were skipped
  state.lastResult = result;
  return result;
}

// merge fresh records into the dataset, de-duped by date+slot (robust to bad/duplicate
// draw numbers from any source). Persists + rebuilds the grid. Returns a result object.
function mergeRecords(fresh, source = 'svl') {
  const seenDS = new Set(), out = [];
  for (const e of state.records) {
    const slot = Object.keys(e)[0], v = e[slot];
    if (v && v.drawDate) { seenDS.add(v.drawDate + '|' + slot); out.push(e); }
  }
  let added = 0;
  for (const e of fresh) {
    const slot = Object.keys(e)[0], v = e[slot];
    if (!v || !v.drawDate) continue;
    const ds = v.drawDate + '|' + slot;
    if (seenDS.has(ds)) continue;
    seenDS.add(ds); out.push(e); added++;
  }
  if (added > 0) {
    fs.writeFileSync(DATA_FILE, JSON.stringify(out, null, 2));
    state.records = out;
    state.grid = buildGridData(out);
  }
  const result = { ok: true, at: new Date().toISOString(), added, source,
    total: state.grid.meta.totalDraws, latest: state.grid.meta.to };
  state.lastUpdate = result.at;
  console.log(`[merge] +${added} draw(s) via ${source}; dataset ${result.total}, latest ${result.latest}`);
  return result;
}

// retry wrapper for the scheduled refresh: only network failures are worth retrying
async function updateWithRetry({ attempts = 3, gapMs = 120000, ...opts } = {}) {
  let last;
  for (let i = 1; i <= attempts; i++) {
    last = await update(opts);
    if (last.ok || last.kind !== 'network') return last;
    if (i < attempts) { console.log(`[update] network fail, retry ${i + 1}/${attempts} in ${Math.round(gapMs / 1000)}s`); await new Promise((r) => setTimeout(r, gapMs)); }
  }
  return last;
}

function latestDraws() {
  const to = state.grid?.meta?.to; if (!to) return { date: null, draws: {} };
  return { date: to, draws: state.grid.actuals[to] || {} };
}

module.exports = { load, update, updateWithRetry, mergeRecords, pull, latestDraws, state, todayISO };
