/**
 * buildConnections.js — parse the WaterWorks "Number Connections" booklet
 * (../cashpot_number_connections.md) into data/connections.json:
 *   number -> { name, playsWith:[...], soulmate:[...], friend:[...], other:[...] }
 *
 * Reference data only — testing showed these pairings do NOT predict the draw.
 * Run once: node buildConnections.js
 */
const fs = require('fs');
const md = fs.readFileSync('../cashpot_number_connections.md', 'utf8');

const nums = (s) => (s.match(/\d{1,2}/g) || []).map(Number).filter((x) => x >= 1 && x <= 36);
const uniq = (a, self) => [...new Set(a)].filter((x) => x !== self);

const conn = {};
// Quick Grid: | # | Name | Numbers That Play With |
const grid = md.slice(md.indexOf('## Quick Grid'), md.indexOf('## Mate Breakdown'));
for (const line of grid.split('\n')) {
  const m = line.match(/^\|\s*(\d{1,2})\s*\|\s*([A-Za-z][^|]*?)\s*\|\s*([0-9,\s]+)\|/);
  if (!m) continue;
  const n = +m[1];
  conn[n] = { name: m[2].trim(), playsWith: uniq(nums(m[3]), n), soulmate: [], friend: [], other: [] };
}
// Mate Breakdown: | # | Name | Soulmate | Friend Mate | Other Mates |
const mate = md.slice(md.indexOf('## Mate Breakdown'), md.indexOf('## Number → Name Key'));
for (const line of mate.split('\n')) {
  const cells = line.split('|').map((c) => c.trim());
  if (cells.length < 6) continue;
  const n = parseInt(cells[1], 10);
  if (!(n >= 1 && n <= 36) || !conn[n]) continue;
  conn[n].soulmate = uniq(nums(cells[3]), n);
  conn[n].friend = uniq(nums(cells[4]), n);
  conn[n].other = uniq(nums(cells[5]), n);
}

fs.writeFileSync('data/connections.json', JSON.stringify(conn, null, 2));
const c = Object.keys(conn).length;
const avg = (Object.values(conn).reduce((a, x) => a + x.playsWith.length, 0) / c).toFixed(1);
console.log(`Wrote data/connections.json — ${c} numbers, avg ${avg} "plays with".`);
console.log(`e.g. 11 Dog: soulmate ${conn[11].soulmate}, friend ${conn[11].friend}, other ${conn[11].other}`);
