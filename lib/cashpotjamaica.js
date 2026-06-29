/**
 * cashpotjamaica.js — PRIMARY results source via cashpotjamaica.com's Supabase API.
 *
 * Clean PostgREST API with date-range filtering and a stable public anon key (no
 * token rotation like SVL). Returns records in the SAME shape as the SVL API so they
 * merge transparently. Schema: { date, name(slot), num, ball1(mega), ball2(monsta) }.
 *
 * Config in cpj.json {url, key}. The key is the public anon key embedded in their
 * page; if it ever changes, re-grab it from the page's SB_KEY constant.
 */
const fs = require('fs');
const path = require('path');

const { url: URL, key: KEY } = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'cpj.json'), 'utf8'));
const SLOTMAP = { EARLYBIRD: 'EarlyBird', MORNING: 'Morning', MIDDAY: 'Midday',
                  MIDAFTERNOON: 'MidAfternoon', DRIVETIME: 'DriveTime', EVENING: 'Evening' };

const mega = (b) => b === 'mega' ? '1' : b === 'white' ? '0' : null;   // gold/mega vs white
const monsta = (b) => b === 'monsta' ? '1' : b === 'white' ? '0' : null;

function toRecord(row) {
  const slot = SLOTMAP[String(row.name || '').toUpperCase()];
  const n = parseInt(row.num, 10);
  if (!slot || !(n >= 1 && n <= 36) || !row.date) return null;
  return { [slot]: {
    drawNumber: String(row.id),          // Supabase row id (we dedup by date+slot anyway)
    winNumber: String(n),
    megaBall: mega(row.ball1),
    monstaBall: monsta(row.ball2),
    extra_number: null, color_ball: null,
    drawDate: row.date,
  } };
}

async function fetchRange(from, to, { timeoutMs = 15000 } = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const u = `${URL}/rest/v1/draws?select=id,date,name,num,ball1,ball2&date=gte.${from}&date=lte.${to}&order=date.asc,name.asc`;
    const res = await fetch(u, {
      headers: { apikey: KEY, Authorization: 'Bearer ' + KEY, Accept: 'application/json', Range: '0-9999' },
      signal: ctrl.signal,
    });
    if (!res.ok) { const e = new Error('cashpotjamaica HTTP ' + res.status); e.status = res.status; throw e; }
    const rows = await res.json();
    const recs = rows.map(toRecord).filter(Boolean);
    if (!recs.length) throw new Error('cashpotjamaica returned no results for range');
    return recs;
  } catch (err) {
    if (err.name === 'AbortError') { const e = new Error(`cashpotjamaica timed out after ${timeoutMs}ms`); e.network = true; throw e; }
    if (err.message && err.message.startsWith('cashpotjamaica HTTP')) throw err;
    const e = new Error('cashpotjamaica network error: ' + err.message); e.network = true; throw e;
  } finally { clearTimeout(timer); }
}

module.exports = { fetchRange };
