/**
 * Cashy — Cash Pot results API + UI server.
 *
 *   GET  /                      the predictor UI (renders public/index.html)
 *   GET  /api/data              full grid dataset (weekday × number, actuals, meta)
 *   GET  /api/latest            most recent day's draws
 *   GET  /api/predict?date=&k=&basis=   day-of-week prediction for a date (+ checks if past)
 *   GET  /api/backtest?basis=   honest walk-forward backtest summary
 *   GET  /api/results?from=&to= raw API passthrough for a date range
 *   POST /api/update            pull latest draws now, merge, rebuild  (GET also allowed)
 *   GET  /api/status            dataset + last-update info
 *   GET  /health                liveness
 *
 * Auto-refresh: a cron job runs 30 minutes after each draw (Jamaica time) and
 * pulls/merges the newest results into data/cashpot_history.json.
 */
const express = require('express');
const path = require('path');
const cron = require('node-cron');
const data = require('./lib/data');
const backup = require('./lib/backup');
const { predictDate, backtest } = require('./lib/predict');
const meanings = require('./lib/meanings');
const methods = require('./lib/methods');

const PORT = process.env.PORT || 4600;
const TZ = 'America/Jamaica';
const app = express();

// load dataset into memory at boot
try {
  data.load();
  methods.init(data.state.grid);   // build sequence + train the ML ensemble
  console.log(`[boot] loaded ${data.state.grid.meta.totalDraws} draws (latest ${data.state.grid.meta.to}); methods ready`);
} catch (e) { console.error('[boot] could not load data/cashpot_history.json —', e.message); process.exit(1); }

app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

app.get('/', (_req, res) => res.sendFile(path.join(__dirname, 'public', 'index.html')));     // admin predictor
app.get('/login', (_req, res) => res.sendFile(path.join(__dirname, 'public', 'login.html')));  // shared sign-in / sign-up
app.get('/upload', (_req, res) => res.sendFile(path.join(__dirname, 'public', 'upload.html'))); // user documents
app.get('/account', (_req, res) => res.sendFile(path.join(__dirname, 'public', 'account.html'))); // profile / password
app.get('/health', (_req, res) => res.json({ ok: true }));

app.get('/api/data', (_req, res) => res.json(data.state.grid));
app.get('/api/latest', (_req, res) => res.json(data.latestDraws()));

app.get('/api/status', (_req, res) => res.json({
  totalDraws: data.state.grid.meta.totalDraws,
  from: data.state.grid.meta.from, to: data.state.grid.meta.to,
  dates: Object.keys(data.state.grid.actuals).length,
  lastUpdate: data.state.lastUpdate, lastResult: data.state.lastResult,
}));

app.get('/api/predict', (req, res) => {
  const date = req.query.date || data.state.grid.meta.to;
  const k = Math.max(1, Math.min(11, parseInt(req.query.k, 10) || 3));
  const basis = req.query.basis === 'all' ? 'all' : 'slot';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return res.status(400).json({ error: 'date must be YYYY-MM-DD' });
  res.json(predictDate(data.state.grid, date, k, basis));
});

app.get('/api/backtest', (req, res) => {
  const basis = req.query.basis === 'all' ? 'all' : 'slot';
  const warmup = parseInt(req.query.warmup, 10);
  res.json(backtest(data.state.grid, basis, Number.isFinite(warmup) ? warmup : 180));
});

app.get('/api/results', async (req, res) => {
  const { from, to } = req.query;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from || '') || !/^\d{4}-\d{2}-\d{2}$/.test(to || ''))
    return res.status(400).json({ error: 'from and to must be YYYY-MM-DD' });
  try { res.json(await data.pull(from, to)); }
  catch (e) { res.status(502).json({ error: e.message, hint: e.status ? 'token may have expired (node getToken.js)' : 'network' }); }
});

// --- meanings (dream chart) lookup -------------------------------------------
app.get('/api/meanings', (_req, res) => res.json(meanings.all()));
app.get('/api/dream', (req, res) => res.json(meanings.search(req.query.q || '')));
app.get('/api/related', (req, res) => {
  const n = parseInt(req.query.n, 10);
  if (!(n >= 1 && n <= 36)) return res.status(400).json({ error: 'n must be 1..36' });
  res.json({ n, name: meanings.meaningsFor(n).name, meanings: meanings.meaningsFor(n),
    connections: meanings.connections(n),       // official booklet pairings
    related: meanings.related(n) });            // keyword-overlap (secondary)
});

// --- multi-method engine + noise filter --------------------------------------
app.get('/api/methods', (_req, res) => res.json({ methods: methods.list(), mlWeights: methods.mlWeights() }));
app.get('/api/methods/predict', (req, res) => {
  const date = req.query.date || data.state.grid.meta.to;
  const k = Math.max(1, Math.min(11, parseInt(req.query.k, 10) || 5));
  const method = req.query.method || 'dowSlot';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return res.status(400).json({ error: 'date must be YYYY-MM-DD' });
  res.json(methods.predict(data.state.grid, date, method, k));
});
app.get('/api/methods/compare', (req, res) => {
  const k = Math.max(1, Math.min(11, parseInt(req.query.k, 10) || 5));
  res.json(methods.compare(data.state.grid, k));
});

const doUpdate = async (_req, res) => {
  const r = await data.update();
  if (r.ok && r.added > 0) methods.init(data.state.grid);   // refresh sequence + ML on new data
  res.json(r);
};
app.get('/api/update', doUpdate);
app.post('/api/update', doUpdate);

// force a pull from the backup source (cashpotresults.info), bypassing SVL
app.get('/api/backup', async (_req, res) => {
  try {
    const fresh = await backup.fetchBackup();
    const r = await data.mergeRecords(fresh, 'backup');
    if (r.added > 0) methods.init(data.state.grid);
    res.json(r);
  } catch (e) { res.status(502).json({ ok: false, error: e.message }); }
});

// --- auto-refresh: 30 minutes after each draw (Jamaica local time) -----------
// draw finish times ≈ 08:55, 10:55, 13:25, 15:15, 17:25, 20:45  → +30 min below
const REFRESH_CRON = ['25 9 * * *', '25 11 * * *', '55 13 * * *', '45 15 * * *', '55 17 * * *', '15 21 * * *'];
for (const expr of REFRESH_CRON) {
  cron.schedule(expr, () => {
    console.log(`[cron ${expr}] refreshing…`);
    data.updateWithRetry({ attempts: 3, gapMs: 120000 })
      .then((r) => { if (r && r.ok && r.added > 0) methods.init(data.state.grid); })
      .catch((e) => console.error('[cron] ', e.message));
  }, { timezone: TZ });
}
console.log(`[cron] auto-refresh scheduled 30 min after each draw (${TZ}): ${REFRESH_CRON.join(' | ')}`);

app.listen(PORT, '0.0.0.0', () => console.log(`Cashy running on port ${PORT}`));

// Best-effort refresh on boot. On hosts that sleep when idle (e.g. Render free tier),
// the cron may not fire, so every wake-up/deploy pulls the latest from the source chain.
data.updateWithRetry({ attempts: 2, gapMs: 5000 })
  .then((r) => { if (r && r.ok && r.added > 0) methods.init(data.state.grid); })
  .catch(() => {});
