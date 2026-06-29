/**
 * meanings.js — the traditional Cash Pot "drimit" chart (number -> meanings).
 *
 * NOTE: a backtest showed meanings do NOT predict the draw (numbers that share
 * meanings co-occur no more than chance). This is a dream/lookup tool — it maps
 * symbols to numbers, which is how players pick — not a statistical edge.
 */
const fs = require('fs');
const path = require('path');

const RAW = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'data', 'meanings.json'), 'utf8'));
const NUMS = Object.keys(RAW).map(Number).sort((a, b) => a - b);

// official WaterWorks "Numbers That Play With" pairings (reference, not predictive)
let CONN = {};
try { CONN = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'data', 'connections.json'), 'utf8')); } catch (e) {}

function meaningsFor(n) { return RAW[n] || null; }
function connectionsFor(n) { return CONN[n] || null; }
function all() { return RAW; }

// search a dream/keyword -> ranked numbers whose meanings match
function search(query) {
  const q = String(query || '').toLowerCase().trim();
  if (!q) return [];
  const terms = q.split(/[\s,]+/).filter(Boolean);
  const out = [];
  for (const n of NUMS) {
    const name = RAW[n].name.toLowerCase();
    const kws = RAW[n].keywords;
    let score = 0; const hits = [];
    for (const t of terms) {
      if (name.includes(t)) { score += 3; hits.push(RAW[n].name); }
      for (const k of kws) { if (k.includes(t)) { score += (k === t ? 2 : 1); hits.push(k); } }
    }
    if (score > 0) out.push({ n, name: RAW[n].name, score, matched: [...new Set(hits)].slice(0, 6) });
  }
  return out.sort((a, b) => b.score - a.score || a.n - b.n);
}

// numbers that share meanings with n (the "cluster"), most-shared first
function related(n, limit = 8) {
  const self = new Set((RAW[n] || { keywords: [] }).keywords);
  const out = [];
  for (const m of NUMS) {
    if (m === n) continue;
    const shared = RAW[m].keywords.filter((k) => self.has(k));
    if (shared.length) out.push({ n: m, name: RAW[m].name, shared: shared.length, words: shared.slice(0, 5) });
  }
  return out.sort((a, b) => b.shared - a.shared || a.n - b.n).slice(0, limit);
}

// official booklet connections for a number, decorated with names
function connections(n) {
  const c = CONN[n];
  if (!c) return null;
  const named = (arr) => (arr || []).map((m) => ({ n: m, name: (CONN[m] || RAW[m] || {}).name || '' }));
  return { n, name: c.name, soulmate: named(c.soulmate), friend: named(c.friend), other: named(c.other), playsWith: named(c.playsWith) };
}

module.exports = { all, meaningsFor, connectionsFor, connections, search, related };
