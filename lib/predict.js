/**
 * predict.js — server-side day-of-week prediction + honest walk-forward backtest.
 * Mirrors the logic in the browser UI so /api routes agree with the page.
 */
function dowOf(iso) { const [y, m, d] = iso.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d)).getUTCDay(); }

function rankNumbers(grid, weekday, basisOrSlot) {
  const counts = basisOrSlot === 'all' ? grid.dowGrid[weekday] : grid.dowSlotGrid[basisOrSlot][weekday];
  return grid.numbers.map((n) => ({ n, c: counts[n] })).sort((a, b) => b.c - a.c || a.n - b.n);
}

// predict one date. basis 'slot' => per draw-time; 'all' => combined hot numbers
function predictDate(grid, date, k = 3, basis = 'slot') {
  const weekday = dowOf(date);
  const actual = grid.actuals[date] || null;
  const out = { date, weekday, weekdayName: grid.dowNames[weekday], k, basis, hasActual: !!actual };

  // additive colour prediction for one slot (most-frequent colour for this weekday)
  function colorFor(slot) {
    if (!grid.megaGrid) return null;
    const mg = grid.megaGrid[slot][weekday], mo = grid.monstaGrid[slot][weekday];
    const megaPick = mg.gold > mg.white ? 'gold' : 'white';
    const monstaPick = mo[1] > mo[0] ? 1 : 0;
    const ca = grid.colorActuals[date] && grid.colorActuals[date][slot];
    return {
      mega: { pick: megaPick, white: mg.white, gold: mg.gold,
              actual: ca ? ca.mega : null, hit: ca && ca.mega != null ? ca.mega === megaPick : null },
      monsta: { pick: monstaPick, count0: mo[0], count1: mo[1],
                actual: ca ? ca.monsta : null, hit: ca && ca.monsta != null ? ca.monsta === monstaPick : null },
    };
  }

  if (basis === 'slot') {
    out.slots = grid.slots.map((slot) => {
      const picks = rankNumbers(grid, weekday, slot).slice(0, k);
      const act = actual ? actual[slot] : null;
      return { slot, picks: picks.map((p) => ({ n: p.n, plays: p.c })),
               actual: act ?? null, hit: act != null ? picks.some((p) => p.n === act) : null,
               color: colorFor(slot) };
    });
    if (grid.megaGrid) {
      const withMega = out.slots.filter((s) => s.color && s.color.mega.actual != null);
      out.megaMatched = withMega.filter((s) => s.color.mega.hit).length;
      out.megaScored = withMega.length;
    }
    if (actual) {
      const scored = out.slots.filter((s) => s.actual != null);
      out.matched = scored.filter((s) => s.hit).length;
      out.scored = scored.length;
      out.randomExpectation = +(k / 36 * scored.length).toFixed(2);
    }
  } else {
    const picks = rankNumbers(grid, weekday, 'all').slice(0, k);
    const dayNums = actual ? Object.values(actual) : [];
    const matched = picks.filter((p) => dayNums.includes(p.n)).map((p) => p.n);
    out.picks = picks.map((p) => ({ n: p.n, plays: p.c, hit: dayNums.includes(p.n) }));
    if (actual) { out.dayNumbers = dayNums; out.matched = matched.length; out.scored = k;
      out.randomExpectation = +((1 - Math.pow(1 - k / 36, 6))).toFixed(2); }
  }
  return out;
}

function zeros7(maxN) { const a = []; for (let w = 0; w < 7; w++) a[w] = new Array(maxN + 1).fill(0); return a; }

// honest walk-forward backtest across every stored date
function backtest(grid, basis = 'slot', warmupDates = 180) {
  const maxN = grid.numbers[grid.numbers.length - 1];
  const dates = Object.keys(grid.actuals).sort();
  const cAll = zeros7(maxN), cSlot = {};
  for (const s of grid.slots) cSlot[s] = zeros7(maxN);
  const Ks = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
  const hits = {}, dayAny = {}; for (const k of Ks) { hits[k] = 0; dayAny[k] = 0; }
  let draws = 0, days = 0, di = 0;

  for (const date of dates) {
    const w = dowOf(date), act = grid.actuals[date];
    if (di >= warmupDates) {
      days++;
      const dayHit = {}; for (const k of Ks) dayHit[k] = false;
      for (const slot of grid.slots) {
        const a = act[slot]; if (a == null) continue;
        const counts = basis === 'all' ? cAll[w] : cSlot[slot][w];
        let rank = 1;
        for (const n of grid.numbers) { if (n === a) continue; if (counts[n] > counts[a] || (counts[n] === counts[a] && n < a)) rank++; }
        draws++;
        for (const k of Ks) if (rank <= k) { hits[k]++; dayHit[k] = true; }
      }
      for (const k of Ks) if (dayHit[k]) dayAny[k]++;
    }
    for (const slot of grid.slots) { const a = act[slot]; if (a == null) continue; cAll[w][a]++; cSlot[slot][w][a]++; }
    di++;
  }

  const rows = Ks.map((k) => {
    const perDraw = hits[k] / draws, perDrawRnd = k / 36;
    const dayHitRate = dayAny[k] / days, dayRnd = 1 - Math.pow(1 - k / 36, 6);
    return { k, perDraw: +(perDraw).toFixed(4), perDrawRandom: +perDrawRnd.toFixed(4), perDrawLift: +(perDraw / perDrawRnd).toFixed(3),
             dayAnyHit: +(dayHitRate).toFixed(4), dayRandom: +dayRnd.toFixed(4), dayLift: +(dayHitRate / dayRnd).toFixed(3) };
  });
  return { basis, warmupDates, draws, days, rows };
}

module.exports = { predictDate, backtest, dowOf };
