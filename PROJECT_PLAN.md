# Eclipvion Trade — Full-Stack Free-Only Master Build Plan (v3)

> **Single Source of Truth:** Unifies the Frontend and Backend plans. Old `FRONTEND_PLAN.md` / `BACKEND_PLAN.md` are removed.
> **v3 changes (from v2 review):** scope tiers (Tier A standalone first, Tier B backend after), region-block testing in Phase 1, honest closed-tab push limits, backend security defaults, legacy-reference cleanup (CoinGecko/Coinlore/CCXT), and stricter test fixtures for the riskiest modules.
> **Implementation Status:** Plan finalized (v3). Execute **one phase at a time** — begin with **Phase 1, Step 1 (Audit Report only, no code changes)**.

---

## Project Objective

Transform **Eclipvion Trade** into a professional, real-data cryptocurrency market analysis and paper trading platform (Frontend `frontend/`, Backend `backend/`).

Everything uses **100% free, open-source technologies** and **public, key-less endpoints only**. No paid APIs, no paid market-data providers, no exchange API keys, no signup-required cloud services.

### Core Principles

- **Zero paid API or subscription dependency.**
- **Zero API keys** (Binance, Bybit, OKX public data need none; push uses self-generated VAPID keys).
- **Real cryptocurrency market data only.** No fake, hardcoded, or estimated values in Frontend or Backend.
- **One centralized market-data service** (`MarketStreamContext` on Frontend <-> `upstreamManager` on Backend).
- **Dual-Mode Architecture:** Provider (`src/services/providers/`) and Storage (`src/services/storage.js`) interfaces let the Frontend run standalone **and** upgrade automatically when `backend/` is running.
- **Professional TradingView-style charting** (open-source Lightweight Charts).
- **Accurate technical indicators** shared between Frontend and Backend, verified against reference values.
- **Reliable multi-exchange fallback chain** with automatic reconnection.
- **Virtual paper trading** on real prices (in-tab locally, or 24/7 on the server with SQLite).
- **Responsive** desktop, laptop, tablet, and mobile UI.

> **Important:** Free public endpoints can change limits or disappear, and some regions (including Pakistan, depending on ISP) block or throttle `binance.com`. Every provider sits behind a replaceable interface, and the fallback chain must be **proven to work with the primary host blocked** (see Phase 1 pass criteria).

---

## Scope Tiers (NEW in v3)

The full plan is large. Build in two tiers so you always have a working app:

- **Tier A — Standalone (no backend needed):** Phases 1, 2A, 2B, 3, 4 (local storage driver), 5 (in-tab alerts), 6 (tests/optimization). Result: complete app running purely in the browser.
- **Tier B — Backend upgrade (optional, plug-in):** Phases B1–B5. Adds shared upstream, 24/7 paper trading, SQLite, closed-tab push, Docker. Requires **zero UI rewrites** because of the provider/storage interfaces.

**Rule:** Do not start Tier B until Tier A passes its criteria. If time is short, Tier A alone is a valid finished product.

---

# 1. Free Technology & Data Sources

### 1.1 Market Data Providers (Key-less Public Endpoints)

| Provider | Purpose | Cost / Key |
| :--- | :--- | :--- |
| **Binance Spot Public REST** | Candles (`/api/v3/klines`), 24h tickers, order book, `exchangeInfo` | Free, no key |
| **Binance Spot WebSocket** | `!miniTicker@arr`, candles, `@aggTrade`, `@depth` | Free, no key |
| **Binance Futures Public REST/WS (`fapi`)** | Mark price, funding, open interest, long/short ratio, taker volume | Free, no key (may be region-restricted) |
| **Binance Market-Data Mirror** (`data-api.binance.vision`, `data-stream.binance.vision`) | Alternate official host if `api.binance.com` is blocked/throttled | Free, no key |
| **Bybit V5 Public API** | First backup exchange | Free, no key |
| **OKX V5 Public API** | Second backup exchange | Free, no key |
| **DexScreener Public API** *(optional, Phase 7)* | Tokens not listed on Binance/Bybit/OKX | Free, no key |

- **Primary:** Binance (via `backend/` gateway when active, otherwise direct).
- **Backups:** Binance Vision mirror -> Bybit V5 -> OKX V5.
- **Removed completely:** CoinGecko, Coinlore, Cloudflare ETH RPC, CCXT. (**v3:** Phase 1 must also grep and remove leftover references, imports, env vars, and `package.json` dependencies for these.)
- **Explicitly excluded (no free unkeyed source):** Market cap, circulating supply, external coin description/logo APIs. Coins are ranked by **real 24h `quoteVolume`** plus a local `coinCategories.json`.

### 1.2 Open-Source Stack

| Layer | Technology | Role |
| :--- | :--- | :--- |
| **Frontend UI & Charts** | React + MUI + TradingView Lightweight Charts | Responsive terminal UI, candlesticks, Heikin-Ashi, sub-panes |
| **Indicator Engine** | Custom verified `taEngine.js` | Shared pure-JS math for Frontend Web Worker & Backend Worker Thread |
| **Browser Storage & Threads** | `localStorage` + `IndexedDB` + Web Workers | Local prefs/journal cache + off-main-thread TA |
| **Backend Server** | Node.js (LTS) + `express` + `ws` + `helmet` + `cors` | REST `/api/v1/*` + WS hub (`ws://localhost:5000/ws`) |
| **Backend Database** | SQLite (`better-sqlite3`, WAL) | `backend/data/eclipvion.db`, no external DB server |
| **Backend Caching** | In-memory LRU + 500-candle ring buffer | No Redis needed |
| **Financial Math** | `decimal.js` | Exact math for margin, fees, ROE%, `tickSize`, `stepSize` |
| **Closed-Tab Push** | `web-push` (self-generated VAPID) + `public/sw.js` | W3C Web Push, no Firebase |

---

# 2. Current Codebase Audit & Optimization (Run Before Coding)

Audit `frontend/src/` and `backend/` **before** implementing anything. Output a written audit report first. **No code changes during the audit.**

### A. API Polling Optimization
- **Issue:** `App.js`, `MarketData.js`, `TradingAnalysis.js`, `TechnicalTab.js`, `TradingCalculator.js`, `MarketSummary.js`, `WatchlistPanel.js` each poll Binance with `setInterval` (duplicate ~2.5 MB `ticker/24hr` downloads, `429`/`418` risk, inconsistent prices).
- **Solution:** One service in `src/context/MarketStreamContext.js`. No component fetches market data on its own.

### B. Remove Simulated & Invented Market Data
- Simulated/hash-based RSI and fake MACD in `MarketData.js`, `TradingAnalysis.js`, `IndicatorsTab.js`, `PredictionsTab.js`.
- Estimated funding rates, fake order-book spread formulas.
- `Math.sin` sparklines.
- Hardcoded wallet balance (`$14,845.50`) in `WalletBalance.js`.
- Invented Market Cap / Dominance / Coinlore / Macro numbers.
- **Rule:** Every displayed metric comes from real candles or real exchange endpoints. If unavailable, show `Loading` / `Unavailable`, never an invented value.

### C. Codebase Cleanup
List dependencies first, then remove only confirmed-unused items, one small commit at a time:
- `frontend/src/components/PositionDetails/`, `frontend/src/components/TradingInputs/`
- `clean_css.py`
- Trailing UTF-16 entries in root `.gitignore`
- Duplicate `fmtPrice` / formatting utilities
- **(v3)** Any leftover CoinGecko/Coinlore/CCXT code, imports, env vars, and dependencies.

### D. Coin Categories
Create shared `coinCategories.json` mapping base assets to `POW`, `L1`, `L2`, `AI`, `Meme`, `DeFi`, `Oracle`, `Other`. Hand-extendable.

---

# 3. Target Directory Architecture

```text
crypto-trading-app/
├── backend/
│   ├── data/
│   │   └── eclipvion.db                 # Auto-created SQLite (gitignored)
│   ├── src/
│   │   ├── config/
│   │   │   ├── env.js                   # PORT, HOST (default 127.0.0.1), CORS_ORIGIN, API_TOKEN, timeouts
│   │   │   └── providers.config.js      # Binance -> Vision -> Bybit -> OKX base URLs
│   │   ├── middleware/
│   │   │   ├── auth.js                  # Optional bearer API_TOKEN (required when HOST != 127.0.0.1)
│   │   │   └── rateLimit.js             # Per-IP limits on REST + WS connections
│   │   ├── db/
│   │   │   ├── sqlite.js
│   │   │   └── repositories/            # walletRepo, ordersRepo, positionsRepo, journalRepo, alertsRepo, prefsRepo
│   │   ├── providers/
│   │   │   ├── providerInterface.js
│   │   │   ├── binanceSpotProvider.js
│   │   │   ├── binanceFuturesProvider.js
│   │   │   ├── bybitProvider.js
│   │   │   └── okxProvider.js
│   │   ├── services/
│   │   │   ├── upstreamManager.js
│   │   │   ├── candleCache.js
│   │   │   ├── depthSync.service.js
│   │   │   ├── screener.service.js
│   │   │   ├── paperTrade.engine.js
│   │   │   └── alertPush.service.js
│   │   ├── workers/
│   │   │   └── taCompute.worker.js
│   │   ├── shared/                      # 1:1 with frontend/src/utils & src/data
│   │   │   ├── taEngine.js
│   │   │   ├── exchangeFilters.js
│   │   │   └── coinCategories.json
│   │   ├── ws/
│   │   │   └── clientHub.js
│   │   ├── routes/
│   │   │   ├── market.routes.js
│   │   │   ├── intelligence.routes.js
│   │   │   ├── screener.routes.js
│   │   │   ├── portfolio.routes.js
│   │   │   ├── alerts.routes.js
│   │   │   └── sync.routes.js
│   │   └── app.js
│   ├── tests/                           # taEngine fixtures, depth-sync gap tests, paper-trading math
│   ├── server.js
│   ├── Dockerfile
│   └── package.json
├── frontend/
│   ├── public/
│   │   └── sw.js
│   └── src/
│       ├── context/MarketStreamContext.js
│       ├── data/coinCategories.json
│       ├── services/
│       │   ├── storage.js               # LocalIndexedDbDriver <-> BackendSyncDriver
│       │   └── providers/
│       │       ├── providerInterface.js
│       │       ├── backendProvider.js   # Tier-0
│       │       ├── binanceProvider.js   # main + Vision mirror
│       │       ├── bybitProvider.js
│       │       └── okxProvider.js
│       ├── utils/
│       │   ├── taEngine.js
│       │   └── exchangeFilters.js
│       ├── workers/taWorker.js
│       └── components/
└── PROJECT_PLAN.md
```

---

# 4. Module A — Centralized Real-Time Market Data Engine

**Frontend:** `MarketStreamContext.js`, `services/providers/*`
**Backend:** `upstreamManager.js`, `clientHub.js`, `market.routes.js`

### 4.1 Provider Interface
One normalized interface: `getExchangeInfo()`, `getTickers()`, `getKlines(symbol, interval, limit)`, `getDepth(symbol, limit)`, `getFuturesMetrics(symbol)`, `subscribe(channels, handler)`. Base URLs live in one config file so blocked hosts can be swapped without touching UI.

### 4.2 Multiplexed WebSocket Streams
- `!miniTicker@arr` — market-wide live prices/volumes.
- `<symbol>@kline_<interval>` — selected coin candle.
- `<symbol>@aggTrade` — aggregated trades.
- `<symbol>@depth` (+ REST snapshot) — order book.

Dynamic subscribe/unsubscribe with reference counting over one socket. No component opens its own socket.

### 4.3 Connection Management
- Reconnect with exponential backoff + jitter.
- Heartbeat ping/pong and stale detection (no message for `N` seconds -> `STALE`).
- Handle Binance's **24-hour connection limit** with a replacement socket opened at `23h 50m`.
- Respect incoming-message rate limits.
- Batch high-frequency updates; flush to React state every `250–500ms`.

### 4.4 Fallback Chain
1. **Tier 0 — Backend Gateway** (`ws://localhost:5000/ws`, `/api/v1/market/*`): tabs share 1 upstream and 1 candle cache. Backend runs `Binance WS -> Binance REST -> Vision -> Bybit -> OKX`.
2. **Tier 1 — Direct Binance WebSocket** (when backend not running).
3. **Tier 2 — Shared Binance REST poller -> `data-api.binance.vision`.**
4. **Tier 3 — Bybit V5 -> OKX V5** (normalized to identical shape).
5. **Tier 4 — Cached data**, labeled `STALE` with exact `lastUpdateTime`.

Keep probing higher tiers in the background and promote automatically. Honor `429`/`418` `Retry-After` strictly.

> **(v3) Region-block requirement:** Fallback must be verified with `api.binance.com` / `stream.binance.com` unreachable (blocked via hosts file or devtools offline-per-domain) to confirm automatic switch to Vision, then Bybit, then OKX with correct status labels.

### 4.5 Shared Distribution & Honest Status Panel
- All views (Watchlist, Marquee, Market Pulse, Screener, Heatmap, Calculator, Summary, Technical, Portfolio, Alerts) read from `MarketStreamContext`.
- Status panel shows active provider (`BACKEND • BINANCE`, `DIRECT • BINANCE`, `BYBIT BACKUP`...), real state (`LIVE`, `CONNECTING`, `RECONNECTING`, `REST FALLBACK`, `BACKUP EXCHANGE`, `STALE`, `DISCONNECTED`), last update time, and **real measured latency only**.

---

# 5. Module B — Real Technical Analysis Engine

**Files:** `taEngine.js` (shared), `taWorker.js`, `taCompute.worker.js`

### 5.1 Indicators (all from real OHLCV)
- **MAs:** EMA `9, 21, 50, 200`; SMA `20, 50, 100, 200`.
- **Momentum:** RSI `14` (Wilder), Stochastic RSI (`14, 14, 3, 3`), MACD (`12, 26, 9`).
- **Volatility:** Bollinger (`20, 2`), ATR `14` (Wilder), ADX `14` (Wilder).
- **Volume:** MFI `14`, OBV, VWAP.
- **Trend:** SuperTrend (`10, 3`), Ichimoku (`9, 26, 52, 26`).

### 5.2 Calculation & Verification
- Fetch **500+ candles** for correct warm-up of EMA 200, Wilder RSI/ADX, Ichimoku.
- Missing candles / new listings: return `null` (render `Insufficient history`), never guess.
- **Incremental live updates:** cache state to last closed candle; recompute only the open candle; label `Live / Incomplete`.
- **(v3) Reference fixtures:** Commit a fixed OHLCV fixture file (e.g. 500 BTCUSDT 1h candles) plus expected outputs exported from TradingView for every indicator. Priority order for verification: **SuperTrend, ADX, Ichimoku, Wilder RSI, Stochastic RSI**. Tolerance defined per indicator (e.g. `1e-6` relative once warmed up). No indicator is wired into UI until its test passes.
- **Single Engine Rule:** `MarketData`, `TechnicalTab`, `IndicatorsTab`, `PatternsTab`, `Screener` all use `taEngine.js` and show identical numbers.

### 5.3 Screener Rate-Limit Safety
- **Standalone:** RSI / Volume-Breakout / Confluence run lazily in `taWorker.js` on the **Top 100 by 24h quote volume** only, cached per timeframe. Others show `Indicator not calculated`.
- **Backend:** `screener.service.js` keeps rolling 500-candle caches for Top 100 via a staggered token-bucket queue and serves `GET /api/v1/screener/snapshot`.

---

# 6. Module C — Professional Charting (`TechnicalTab.js`)

Open-source **TradingView Lightweight Charts**.

- **Core (Phase 2A):** 500+ candles + live updates; dynamic sub-cent precision (up to 12 decimals); volume histogram, EMA overlays, crosshair OHLCV legend, zoom/scroll, responsive resize, Fullscreen; timeframes `1m, 3m, 5m, 15m, 30m, 1h, 2h, 4h, 6h, 12h, 1d, 1w, 1M`; time-synced `RSI 14` and `MACD` sub-panes.
- **Advanced (Phase 2B):** toggleable `EMA 9/21/50/200`, Bollinger, VWAP, SuperTrend, Fibonacci Retracement, Classic Pivots; modes Candlestick / Heikin-Ashi / Line / Area; `Entry`, `TP`, `SL`, `Liquidation` lines with **"Set on Chart"** synced with `TradingCalculator`; `1x1`, `2x1`, `2x2` multi-chart (desktop) + PNG snapshot.

---

# 7. Module D — Real Market Intelligence

### A. Synchronized Order Book & Depth
- Top 20 bids/asks, cumulative qty, spread (USD and BPS), imbalance %, depth chart.
- **Strict sequence sync:** open `@depth` first -> buffer -> fetch REST `/api/v3/depth` snapshot -> drop events with `u <= lastUpdateId` -> apply first event where `U <= lastUpdateId + 1 <= u` -> every later event must satisfy `U === prev_u + 1`; on any gap, re-snapshot.
- **(v3) Tests:** simulate out-of-order, duplicate, and gapped events and assert automatic re-snapshot.

### B. Large Market Trades
- `@aggTrade` with aggressor side, price, qty, USDT notional above a configurable threshold (e.g. `$25,000+`). Labeled **"Large Market Trades"**, never "whales".

### C. Futures Dashboard (`fapi`)
- Funding rate + countdown, Open Interest, Global Long/Short Ratio, Taker Buy/Sell Volume.
- **(v3)** `fapi` is frequently region-restricted. If a coin has no contract or `fapi` fails, show `Unavailable` with the exact reason (HTTP status / "restricted location"). Must be tested with `fapi` blocked. Never placeholder numbers.
- Every metric card shows **Data Source** and **Last Update Time**.

---

# 8. Module E — Paper Trading Wallet, Engine & Portfolio

### 8.1 Virtual Wallet
- Activate `WalletBalance.js`; default **`$10,000.00 USDT`**, Reset Wallet, Custom Top-Up.
- Track Available Balance, Used Margin, Unrealized PnL, Realized PnL, Total Equity.

### 8.2 Swappable Storage (`storage.js`)
- **Standalone:** `localStorage` (settings/templates) + `IndexedDB` (orders, positions, journal, equity snapshots).
- **Backend:** SQLite tables `wallets`, `orders`, `positions`, `trades_journal`, `equity_snapshots`, `alerts`, `push_subscriptions`, `user_preferences`; `POST /api/v1/sync/import-local` migrates browser history to the server.

### 8.3 Order Realism
- Market & Limit, Long & Short, Spot & USDT-M Futures simulation with leverage.
- Exact `tickSize` / `stepSize` / `minNotional` rounding via `decimal.js`.
- Fees: default `0.1%` Spot; Futures `0.02%` Maker / `0.05%` Taker. Simulate 8h funding when `fapi` data is available, otherwise badge "funding simulation disabled".
- Limit entries, TP, SL, Liquidation evaluated on every price batch — in-tab when standalone; 24/7 on server (`paperTrade.engine.js`) in Tier B.
- Badge all wallet/order screens **Paper Trading Simulator**.
- **(v3) Tests:** margin, fee, liquidation price, ROE%, partial-close, and rounding edge cases (tiny `stepSize`, `minNotional` rejection).

### 8.4 Portfolio & Trade Journal
- **Open Positions:** Symbol, Side, Entry, Mark, Qty, Margin, Leverage, Liq. Price, Unrealized PnL, ROE%, Edit TP/SL, Partial Close (`25%`, `50%`), `100%` Market Close.
- **Journal & Analytics:** order history, fills, Realized PnL, Equity Curve, Win Rate, Profit Factor, Avg Win vs Avg Loss, CSV/JSON export.

---

# 9. Module F — Heatmap, Screener & Confluence Matrix

- **Heatmap (Treemap + Table):** sized by **real 24h quote volume**; colored by **real 1h** (from `1h` klines / rolling window ticker) or 24h change; grouped by `coinCategories.json` sector; source + timestamp labels.
- **Screener:** sort by Price, 24h %, 1h %, 24h Quote Volume, Trade Count, `ATR%`; filter `All`, `Favorites`, sector chips, `Volume > $10M`, `Volume > $100M`, `RSI < 30`, `RSI > 70`, `Volume Breakout` (Top-100 rule).
- **Confluence Matrix:** `5m, 15m, 1h, 4h, 1d` Bullish/Bearish/Neutral using the disclosed rule (`EMA 21/50 alignment + RSI 14 regime + MACD histogram sign`), labeled an indicator summary, not financial advice.

---

# 10. Module G — Alerts, Web Push & Command Palette

- **Alerts:** price above/below, `%` rise/drop, `RSI < 30/> 70`, Volume Breakout.
  - *Standalone:* evaluated from `MarketStreamContext` while the app is open -> toast, optional sound, Browser Notification (permission asked on first alert creation).
  - *Backend:* `alertPush.service.js` evaluates 24/7 and sends closed-tab push via VAPID + `public/sw.js`.
  - **(v3) Honest limits:** Closed-tab alerts work **only while the backend process is running**. If it runs on a PC that is off/asleep, no alerts fire. The UI must state this clearly and show backend status next to alert settings. For true 24/7 use, host on an always-on machine (home server / free-tier VPS) — optional, not required.
- **Command Palette (`Ctrl+K` / `Cmd+K`):** search USDT pairs, switch timeframes/views, toggle indicators, open tools.
- **Saved Calculator Templates:** persist locally and in SQLite (e.g. "Scalp 20x — 1% Risk").

---

# 11. Module H — Shareable Trading Cards (Optional / Last)

PNG cards from `CalculatorSummaryCard`, Open Positions, Closed Journal Trades. Distinguish **Projected Setup** vs **Simulated Realized Result** with a `SIMULATED` watermark.

---

# 12. Backend API & WebSocket Reference (`/api/v1`)

| Endpoint / Channel | Method | Purpose |
| :--- | :--- | :--- |
| `/api/v1/health` | `GET` | Health, active provider, state, latency, `vapidPublicKey` |
| `ws://localhost:5000/ws` | `WS` | `tickers:all`, `kline:<sym>:<tf>`, `depth:<sym>`, `trades:<sym>`, `status:provider`, `portfolio:events` |
| `/api/v1/market/exchange-info` | `GET` | USDT pairs + filters |
| `/api/v1/market/tickers` | `GET` | Cached 24h tickers + 1h rolling |
| `/api/v1/market/klines` | `GET` | 500+ cached candles |
| `/api/v1/market/indicators` | `GET` | `taEngine` snapshot |
| `/api/v1/intel/depth/:symbol` | `GET` | Validated Top-20 book |
| `/api/v1/intel/large-trades/:symbol` | `GET` | Large `@aggTrade` prints |
| `/api/v1/intel/futures/:symbol` | `GET` | Funding, OI, L/S, taker volume |
| `/api/v1/screener/snapshot` | `GET` | Top-100 screener + heatmap + confluence |
| `/api/v1/portfolio/*` | `GET/POST/PATCH` | Wallet, orders, positions, close, journal export |
| `/api/v1/alerts/*` | `GET/POST/DELETE` | Alert CRUD + `/push-subscribe` |
| `/api/v1/sync/import-local` | `POST` | Browser state -> SQLite |

### 12.1 Backend Security Defaults (NEW in v3)
- Bind to `127.0.0.1` by default (`HOST` env). Binding to `0.0.0.0` or deploying publicly **requires** `API_TOKEN` (bearer auth on `/api/v1/portfolio/*`, `/alerts/*`, `/sync/*` and on the WS handshake).
- Strict `CORS_ORIGIN` allow-list (no `*` outside dev), `helmet`, request body size limits, per-IP rate limits, WS max-connections cap.
- Validate all inputs (symbol format, numeric ranges) on every route; never interpolate user input into SQL (use prepared statements).
- VAPID private key and `API_TOKEN` live in `.env` (gitignored), never in the repo.

---

# 13. Performance, Stability & Honesty

- **Frontend:** selector-based context subscriptions, 250–500ms batching, Web Workers, lazy-loaded heavy views, virtualized 400+ row tables, strict cleanup of sockets/charts/timers.
- **Data:** single shared source, deduplicated in-flight kline requests, rate-limit-aware queue with retry/backoff, visible `lastUpdatedAt`.
- **Resilience:** Error Boundaries and `Loading`, `Empty`, `Reconnecting`, `Stale`, `Unavailable` states.
- **Legal:** footer disclaimer — *"Paper trading simulator for educational purposes only — not financial advice"* — and data-source labels on every panel.

---

# 14. Phased Roadmap

> **Execution Strategy:** One phase per change. Test before moving on. Tier A first; Tier B phases (`B1–B5`) plug in afterwards (or alongside) with zero UI rewrites.

## TIER A — Standalone App

### Phase 1 — Audit & Data Foundation *(Highest Priority)*
1. Audit `frontend/src/` and `backend/`; output a written report (**no code changes**).
2. Create `coinCategories.json`, `providerInterface.js`, and Binance / Vision / Bybit / OKX adapters.
3. Build `MarketStreamContext.js`: one multiplexed WebSocket, reconnect, backoff, 24h rotation, REST/backup fallback.
4. Replace all duplicate `setInterval` polling with `MarketStreamContext`.
5. 500-candle cache + verified `taEngine.js` + `taWorker.js` with unit tests (fixtures per §5.2).
6. Remove all fake/simulated values and **legacy CoinGecko/Coinlore/CCXT references**; add `Loading` / `Unavailable` states; clean confirmed dead files.
- **Pass Criteria:** All views show 100% real, shared data; no fake numbers; `taEngine` tests pass; **app still works with `api.binance.com` blocked (falls back to Vision/Bybit/OKX with correct status labels)**; `npm run build` has 0 errors / 0 warnings.

### Phase 2A — Core Charting Workspace
- Upgrade `TechnicalTab.js` with 500+ cached candles, live updates, all 13 timeframes, volume, EMA overlays, Fullscreen, time-synced `RSI 14` & `MACD` panes.

### Phase 2B — Advanced Chart Tools
1. Bollinger, VWAP, SuperTrend, Fibonacci, Pivot overlays.
2. Heikin-Ashi, Line, Area modes.
3. Entry/TP/SL/Liquidation overlays + "Set on Chart" synced with `TradingCalculator`, PNG export, `1x1 / 2x1 / 2x2` multi-chart.

### Phase 3 — Real Market Intelligence
1. Validated order-book sync + depth chart (direct adapter).
2. Large Market Trades tape and `fapi` Futures Dashboard with honest `Unavailable` handling (tested with `fapi` blocked).

### Phase 4 — Paper Trading Wallet & Portfolio (Local)
1. `storage.js` with `LocalIndexedDbDriver` (+ stubbed `BackendSyncDriver` interface), `decimal.js`, `exchangeFilters.js`.
2. Activate `WalletBalance.js` (`$10,000 USDT`); paper engine (Market/Limit, Spot/Futures, leverage, fees, rounding, in-tab TP/SL/Liquidation).
3. Portfolio & Trade Journal view (Open Positions, Partial Close, Equity Curve, Win Rate, Profit Factor, CSV/JSON export).

### Phase 5 — Heatmap, Screener, Alerts & Command Palette
1. Volume-sized Treemap (real 1h + 24h), Top-100 Screener filters, Confluence Matrix.
2. In-tab Price/RSI/Breakout alerts, `Ctrl+K` palette, Saved Calculator Templates.

### Phase 6 — Optimization & Stress Testing (Tier A)
- Optimize renders; test WS drops, primary-host blocks, `429` backoff, order-book gaps, paper-trading edge cases; zero-warning production build.

## TIER B — Backend Upgrade *(only after Tier A passes)*

### Phase B1 — Market Gateway & WebSocket Hub
1. Modular `backend/src/` (`express`, `ws`, `helmet`, `cors`, `compression`), `upstreamManager.js`, `candleCache.js`, security defaults (§12.1).
2. Expose `/api/v1/health`, `/api/v1/market/*`, `ws://localhost:5000/ws`.
3. Add `backendProvider.js` as Tier-0 with automatic fallback to direct mode.
- **Pass:** `LIVE (BACKEND)` when server on; seamless switch to `LIVE (DIRECT)` when it stops.

### Phase B2 — Server-Side Intelligence
- `depthSync.service.js`, `/api/v1/intel/*`, `taCompute.worker.js`, `/api/v1/market/indicators`.

### Phase B3 — SQLite & 24/7 Paper Engine
- SQLite schema + repositories, `BackendSyncDriver`, `paperTrade.engine.js` (24/7 execution, 8h funding), `/api/v1/portfolio/*`, `/api/v1/sync/import-local`.

### Phase B4 — Screener Service & Push Alerts
- `screener.service.js` + `/api/v1/screener/snapshot`; `alertPush.service.js`, VAPID `web-push`, `public/sw.js`, `/api/v1/alerts/*` (with the honest "backend must be running" UI note).

### Phase B5 — Docker Single-Origin & Stress Testing
- Nginx `/api` + `/ws` proxy in `frontend/Dockerfile`, SQLite volume in `docker-compose.yml`, backend load/reconnect tests, auth and rate-limit verification.

## Phase 7 — Optional Extras
1. Shareable Simulated Trade / PnL PNG cards.
2. Optional DexScreener lookup for non-Binance tokens.

---

# 15. Strict Development Rules & AI Workflow

### Strict Rules
1. **No paid APIs or subscriptions.** No CoinGecko or Coinlore.
2. **No exchange or third-party API keys.**
3. **No mandatory paid dependencies.**
4. **No fake, hardcoded, or estimated market data.** No Market Cap or any metric without a free real source.
5. **One shared WebSocket per layer** (1 backend upstream; 1 frontend to backend or direct). No per-component sockets or duplicate pollers.
6. **Do not break existing working UI, responsiveness, or navigation.**
7. **Do not remove files without verifying dependencies first.**
8. **Never implement multiple phases in one change.** Test each phase first.
9. **Identical verified math:** `taEngine.js`, order-book sync, and paper-trading math all unit-tested.
10. **Honest labeling:** mark data `LIVE`, `CACHED`, `STALE`, `UNAVAILABLE`; label paper trading `SIMULATOR`.
11. **(v3) Tier discipline:** finish and verify Tier A before touching Tier B.
12. **(v3) Backend security:** localhost-only by default; token auth required for any non-local deployment.

### How to Execute With AI Coding Tools
- Feed **one phase at a time** (Sections 1, 15, and the target phase).
- Start with **Phase 1, Step 1 (Audit Report Only)** -> review -> approve step by step.
- After each phase: run unit tests, `npm run build` (0 errors / 0 warnings), test desktop + mobile viewports, test with primary host blocked (Phases 1+), then `git commit` before the next phase.

#### Starter prompt for Phase 1, Step 1
> Read `PROJECT_PLAN.md` Sections 1, 2, 15 and Phase 1. Do **only Step 1**: audit `frontend/src/` and `backend/` and write an audit report listing (a) every component that polls market data or uses `setInterval`, (b) every fake/simulated/hardcoded value, (c) dead files and their dependents, (d) leftover CoinGecko/Coinlore/CCXT references, (e) duplicate formatting utilities. **Do not change or delete any code.** Stop after the report.