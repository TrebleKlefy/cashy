# Cashy

A small Node service that serves the Cash Pot day-of-week predictor UI, exposes the
results data over HTTP, and **auto-refreshes the dataset 30 minutes after each draw**.

## Run

```bash
cd cashy
npm install
npm start           # http://localhost:4600
```

Under PM2 (keeps it alive + restarts on crash/reboot):

```bash
npm install -g pm2          # if you don't have it
pm2 start ecosystem.config.js
pm2 logs cashy
pm2 save                    # persist across reboots (with: pm2 startup)
```

## Deploy on Render

This folder is a self-contained repo (`render.yaml` included). Steps:

1. **Push this `cashy` folder to its own GitHub repo** (see commands below).
2. In Render: **New → Web Service** → connect the repo. Render reads `render.yaml`, or set:
   - Build command: `npm install`
   - Start command: `npm start`
   - Health check path: `/health`
3. Deploy. Render injects `PORT`; the server already uses it and binds `0.0.0.0`.

**Free tier note:** the service sleeps after 15 min idle, so `node-cron` won't fire while
asleep. The app pulls fresh data **on every wake/boot** (and on the ↻ button), so it
self-heals when visited. For guaranteed scheduled pulls either upgrade to **Starter**
(no sleep) or point a free external pinger (e.g. cron-job.org) at `/api/update` at draw
times.

**Data persistence:** Render's disk is ephemeral. The committed `data/cashpot_history.json`
holds the full 2021→present history and ships with each deploy; runtime updates are
re-pulled from the live sources after a restart, so nothing is lost. For updates that
survive restarts, add a paid Render disk (see the commented block in `render.yaml`).

## Routes

| Route | What it returns |
|---|---|
| `GET /` | the predictor UI |
| `GET /api/data` | full grid dataset (weekday × number counts, actuals, meta) |
| `GET /api/latest` | the most recent day's draws |
| `GET /api/predict?date=YYYY-MM-DD&k=3&basis=slot` | prediction for a date (and hit-check if the day is past). `basis` = `slot` or `all`, `k` = 1–11 |
| `GET /api/backtest?basis=slot` | honest walk-forward backtest (all pick-sizes) |
| `GET /api/results?from=YYYY-MM-DD&to=YYYY-MM-DD` | raw API passthrough for a range |
| `GET` or `POST /api/update` | pull the latest draws now, merge, rebuild |
| `GET /api/status` | dataset span + last-update info |
| `GET /health` | liveness check |

## Auto-refresh

`server.js` schedules six cron jobs (timezone `America/Jamaica`), each 30 minutes
after a draw finishes (≈ 09:25, 11:25, 13:55, 15:45, 17:55, 21:15). Each run pulls the
trailing 10 days, merges any new draws into `data/cashpot_history.json` (de-duped by
draw number), and rebuilds the in-memory grid the API and UI serve.

## Data sources

`update()` tries three sources in priority order and uses the first that succeeds
(merging is de-duped by date+slot, so mixing sources is safe):

1. **cashpotjamaica.com** (PRIMARY) — a Supabase REST API (`/rest/v1/draws`) with
   date-range filtering and a stable public anon key. Config in `cpj.json {url, key}`.
   Covers 2025-04 → present; recent days are complete.
2. **cashpotresults.info** (backup) — static-HTML scrape of the current month.
3. **SVL test-results API** (last resort) — needs the bearer token in `token.json`.
   Authoritative numbers, but the service is flaky and the token can rotate.

- `data/cashpot_history.json` — the dataset (grows automatically). Holds the full
  2021→present history (older years came from SVL; kept even though the newer sources
  only go back to 2025).
- `cpj.json` — cashpotjamaica Supabase url + public key. If the key ever changes,
  re-grab it from the `SB_KEY` constant in their page source.
- `token.json` — SVL bearer token (only used if both newer sources fail). Refresh with
  `node getToken.js` if SVL ever returns 401.

## Notes

The predictor is a day-of-week frequency method. An honest backtest over ~9,800 draws
shows it tracks the random baseline (lift ≈ 1.0) — Cash Pot's main number is effectively
uniform. The tool is for exploring and testing that, not a guaranteed edge.
