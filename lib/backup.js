/**
 * backup.js — fallback results source: https://cashpotresults.info/
 *
 * SVL's API (test-results.supremeventures.com) goes down sometimes. This scrapes
 * the static HTML at cashpotresults.info (no token needed) and returns records in
 * the SAME shape as the SVL API, so they merge into the dataset transparently.
 *
 * The homepage carries the current month's complete days plus today's partial day.
 */
const MONTHS = { Jan: '01', Feb: '02', Mar: '03', Apr: '04', May: '05', Jun: '06',
                 Jul: '07', Aug: '08', Sep: '09', Oct: '10', Nov: '11', Dec: '12' };
const COL_SLOTS = ['EarlyBird', 'Morning', 'Midday', 'MidAfternoon', 'DriveTime', 'Evening']; // table column order

const unescape = (s) => String(s)
  .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
  .replace(/&#0?39;/g, "'").replace(/&quot;/g, '"').replace(/&nbsp;/g, ' ');
const cellText = (c) => unescape(c.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
const rowsOf = (table) => (table.match(/<tr[\s\S]*?<\/tr>/gi) || [])
  .map((tr) => (tr.match(/<t[dh][\s\S]*?<\/t[dh]>/gi) || []).map(cellText));

function parseDate(s) { const m = s.match(/(\d{1,2})\s+([A-Z][a-z]{2})\s+(\d{4})/); return m ? `${m[3]}-${MONTHS[m[2]]}-${m[1].padStart(2, '0')}` : null; }
function addDays(iso, n) { const [y, m, d] = iso.split('-').map(Number); const t = new Date(Date.UTC(y, m - 1, d)); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); }
function rec(slot, drawNumber, winNumber, mega) {
  return { [slot]: { drawNumber: String(drawNumber), winNumber: String(winNumber),
    megaBall: mega, monstaBall: null, extra_number: null, color_ball: null, drawDate: null } };
}

function parse(html) {
  const tables = html.match(/<table[\s\S]*?<\/table>/gi) || [];
  const out = [];
  let latestDate = null;

  // --- monthly archive table: header row == the 6 draw labels ---
  for (const t of tables) {
    const rows = rowsOf(t);
    if (!rows.length) continue;
    const head = rows[0].map((x) => x.toLowerCase());
    const isMonthly = head.length >= 6 && /early/.test(head[0]) && /evening/.test(head[5] || head[head.length - 1]);
    if (!isMonthly) continue;
    for (let i = 1; i + 2 < rows.length + 1; i++) {
      const date = rows[i] && rows[i].length === 1 ? parseDate(rows[i][0]) : null;
      if (!date) continue;
      const nums = rows[i + 1], wins = rows[i + 2];
      if (!nums || !wins || nums.length < 6 || wins.length < 6) continue;
      if (!latestDate || date > latestDate) latestDate = date;
      for (let c = 0; c < 6; c++) {
        const id = (nums[c] || '').replace(/[#\s]/g, '');
        const wm = (wins[c] || '').match(/(\d{1,2})\s*,?\s*(WB|MB)?/i);
        if (!id || !wm) continue;
        const r = rec(COL_SLOTS[c], id, wm[1], wm[2] && wm[2].toUpperCase() === 'MB' ? '1' : wm[2] ? '0' : null);
        r[COL_SLOTS[c]].drawDate = date;
        out.push(r);
      }
      i += 2; // consumed a 3-row block
    }
    break;
  }

  // --- today's partial day: per-draw "Slot #Draw NNNNN" rows ---
  const todayTable = tables.find((t) => /#\s*Draw\s*\d+/i.test(t));
  if (todayTable) {
    const rows = rowsOf(todayTable);
    const todayDate = latestDate ? addDays(latestDate, 1) : null;
    for (let i = 0; i < rows.length; i++) {
      const head = (rows[i][0] || '');
      const m = head.match(/(Early\s*Bird|Morning|Midday|Mid\s*Afternoon|Drive\s*Time|Evening)\s*#\s*Draw\s*(\d+)/i);
      if (!m) continue;
      const slot = m[1].replace(/\s+/g, '').replace(/^Early/i, 'Early').replace(/Bird$/i, 'Bird');
      const canon = { earlybird: 'EarlyBird', morning: 'Morning', midday: 'Midday', midafternoon: 'MidAfternoon', drivetime: 'DriveTime', evening: 'Evening' }[slot.toLowerCase()];
      const next = rows[i + 1] || [];
      const win = (next[0] || '').match(/\d{1,2}/);
      if (!canon || !win || !todayDate) continue;
      const r = rec(canon, m[2], win[0], null); r[canon].drawDate = todayDate;
      out.push(r);
    }
  }

  return out;
}

async function fetchBackup() {
  const res = await fetch('https://cashpotresults.info/', {
    headers: { 'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36',
      'Accept': 'text/html' },
  });
  if (!res.ok) { const e = new Error('backup source HTTP ' + res.status); e.status = res.status; throw e; }
  const html = await res.text();
  const records = parse(html);
  if (!records.length) throw new Error('backup source returned no parseable results');
  return records;
}

module.exports = { fetchBackup, parse };
