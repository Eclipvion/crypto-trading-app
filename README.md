# Eclipvion Trade — Real-Data Crypto Market Analysis & Paper Trading Terminal

A **100% free, key-less, real-data** cryptocurrency market intelligence, technical charting, risk calculation, and paper-trading terminal built with **React 19**, **Material UI v7**, **TradingView Lightweight Charts**, and an optional **Node.js 24 Market Gateway** (`Express`, `ws`, `node:sqlite` WAL, `worker_threads`, `decimal.js`, and self-hosted W3C VAPID `web-push`).

> **Disclaimer:** *Eclipvion Trade is a paper-trading simulator and technical indicator workspace for educational purposes only — not financial advice. Zero paid APIs, zero exchange API keys, and zero fabricated market numbers are used.*

---

## Architecture & Multi-Provider Failover Chain

Every price, candle, indicator, spread, funding metric, and paper-trade fill derives from live public exchange streams with automatic resilient failover:

`Tier-0 Local Backend Gateway (/api/v1 & /ws)` -> `Binance Public Spot/Futures` -> `Binance Vision Mirror (data-api.binance.vision)` -> `Bybit V5 Public` -> `OKX V5 Public` -> `Cached / STALE Fallback`

- **Tier A — Standalone Browser Mode:** Runs out of the box with `npm start` or static hosting (`LocalIndexedDbDriver` using `localStorage` + `IndexedDB`, Web Worker `ta.worker.js`, and direct public exchange streams).
- **Tier B — Full-Stack Local Gateway Mode:** Adds shared upstream WebSocket fan-out, 500+ candle LRU caching, `worker_threads` TA computation, strict `U`/`u` sequence-validated Order Book sync, persistent `node:sqlite` WAL database, 24/7 Limit/TP/SL/Liquidation paper execution, Top-100 Screener worker, and closed-tab VAPID Web Push alerts.

---

## Key Modules

1. **Global Terminal Shell (`App.js`, `Sidebar/`, `CommandPalette/`):**
   - Real exchange macro header: **24h USDT Quote Volume**, **Market Breadth (% Advancers / Decliners)**, **BTC Volume Share**, and **Live Provider / Latency Status Pill**.
   - `Ctrl+K` / `Cmd+K` Command Palette across 400+ USDT pairs, views, alerts, calculator actions, and timeframes.
2. **Market Dashboard, Volume Heatmap & Confluence (`MarketData/`):**
   - Bruls–Huizing–van Wijk squarified **Volume Treemap Heatmap** sized by real 24h `quoteVolume` and colored by **Real `1h %`** (from `1h` klines) or **`24h %`**, grouped by `coinCategories.json` sectors.
   - **Top-100 Screener** with sector chips, technical filters (`Vol > $10M`, `Vol > $100M`, `RSI < 30`, `RSI > 70`, `Vol Breakout >= 2x SMA20`), and multi-column sorting.
   - **5-Timeframe (`5m, 15m, 1h, 4h, 1d`) Confluence Matrix** with disclosed mathematical rules.
3. **Pro Analytics & Market Intelligence (`TradingAnalysis/`):**
   - **Technical Workspace:** All 13 timeframes (`1m`–`1M`), 500+ cached candles, `Candlestick` / `Heikin-Ashi` / `Line` / `Area`, `EMA 9/21/50/200`, `Bollinger`, `VWAP`, `SuperTrend`, `Fibonacci`, `Classic Pivots`, synced `RSI(14)` & `MACD` sub-panes, `1x1 / 2x1 / 2x2` Multi-Chart Grid, interactive **Set on Chart** Entry/TP/SL/Liquidation lines, Fullscreen, and PNG chart snapshot export.
   - **Order Book & Futures Intel:** Sequence-synced Top-20 Bid/Ask book + cumulative Depth Chart, `@aggTrade` Large Market Trades tape, and public `fapi` / Bybit linear Futures metrics (with honest `Unavailable` states when region-restricted or Spot-only).
   - **Patterns, Indicators & Statistical Projections:** Verified OHLCV math (`taEngine.js`) — zero `Math.random()` or hash placeholders.
4. **6-in-1 Trade Calculator, Templates & Share Cards (`TradingCalculator/`):**
   - PnL & Futures, Risk & Position Sizing, Target Exit, DCA Grid, Compound Growth, and Scale-Out calculators with saved custom risk templates, **1-click Send to Paper Simulator**, and Retina `PROJECTED • SIMULATED` PNG Trade Cards.
5. **Paper Trading Wallet, Engine & Portfolio Journal (`Portfolio/`, `WalletBalance/`):**
   - `$10,000.00 USDT` virtual wallet (Reset & Custom Top-Up), Spot & USDT-M Futures Market/Limit orders, `decimal.js` `tickSize`/`stepSize`/`minNotional` enforcement, `25% / 50% / 100%` closes, live TP/SL editing, interactive SVG Equity Curve, Win Rate / Profit Factor analytics, CSV/JSON export, local-to-SQLite sync, and `SIMULATED PAPER RESULT` PNG cards.
6. **Price, RSI & Breakout Alerts (`Alerts/`, `public/sw.js`):**
   - Price Above/Below, 24h `%` Rise/Drop, `RSI(14)` Oversold/Overbought, and `2x` Volume Breakout alerts with synthesized Web Audio chime, Browser Notifications, and self-hosted VAPID Web Push when the local backend is running.

---

## Getting Started

### Prerequisites
- **Node.js v24+** (recommended for built-in `node:sqlite` in `backend/`) and `npm`

### 1. Run Backend Gateway (Optional Tier B — Recommended)
```bash
cd backend
npm install
npm start
```
The gateway listens on `http://127.0.0.1:5000` (`REST /api/v1/*` and `WS ws://127.0.0.1:5000/ws`). Copy `backend/.env.example` to `backend/.env` if you wish to customize port, CORS, or `API_TOKEN`.

### 2. Run Frontend Terminal
```bash
cd frontend
npm install
npm start
```
Open `http://localhost:3000`. If the backend is running, the status pill automatically upgrades to `LIVE • BACKEND`; if stopped, it seamlessly switches to direct exchange streaming.

### 3. Single-Origin Docker Deployment
```bash
docker compose up --build
```
Serves the React SPA + Nginx reverse proxy (`/api` and `/ws` -> `backend:5000`) at `http://localhost:3000` with persistent SQLite + VAPID storage in `./backend/data`.

---

## Automated Verification

```bash
# Run all 22 backend math, depth-sync, paper-engine, screener, VAPID push & security tests
node --test backend/tests/*.test.js

# Build zero-warning production frontend bundle
npm --prefix frontend run build
```
