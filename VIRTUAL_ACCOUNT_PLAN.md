# VIRTUAL_ACCOUNT_PLAN.md — Virtual Accounts (OTP + Local SQLite + Reports), API Gateway, Load Balancing & Instant Tab Performance Plan

> **Scope:** Planning Document Only (No code changes until approved).
> **STRICT ZERO-INVESTMENT (`$0.00` FOREVER) RULE:** Every single component in this plan uses **100% Free Built-In Node.js / Browser APIs or Custom In-House Code** — zero paid APIs, zero paid SMTP/SMS gateways, zero cloud databases, zero Redis/Auth0/Firebase bills, and zero extra paid packages.

| Component | Solution Used | Cost |
| :--- | :--- | :--- |
| **API Gateway** | Custom in-house Node.js middleware (`apiGateway.js`) + open-source Nginx | **$0 (Custom)** |
| **Load Balancer** | Node.js built-in `node:cluster` (multi-CPU) + Nginx `least_conn` | **$0 (Built-in)** |
| **Database** | Node.js 24 built-in `node:sqlite` (`backend/data/eclipvion.db` WAL) | **$0 (Built-in)** |
| **Auth & Password Crypto** | Node.js built-in `node:crypto` (`scryptSync`, `SHA-256`, `randomBytes`) | **$0 (Built-in)** |
| **6-Digit Verification Code** | Custom `node:crypto` (`randomInt`) OTP Engine + Instant In-App Security Dispatch (plus optional free personal Gmail SMTP via built-in `node:tls` — zero paid mail services) | **$0 (Custom)** |
| **Account PDF / CSV Report** | Custom HTML/SVG Print-to-PDF Statement + Native CSV/JSON generator | **$0 (Custom)** |

---

# PART A — Why the Website Feels Heavy / Slow on Tab Clicks (Root-Cause Diagnosis)

Code audit of `frontend/src/` and `backend/src/` identified **5 exact bottlenecks** causing lag when clicking between tabs (`Dashboard`, `Analytics`, `Trade Calc`, `Portfolio`, and sub-tabs):

1. **Global Full-Tree Re-Render Every 300ms (`App.js` + `MarketStreamContext.js`):**
   - `MarketStreamContext` flushes `tickersMap` (400+ coins) and `lastUpdatedAt` every `300ms` (`3.3x` per second).
   - Because `App.js` subscribes directly to `useMarketStream()`, **every 300ms the entire React tree (`App -> Sidebar -> Watchlist -> Active View`) re-renders**, competing with your mouse click on the main UI thread.
2. **Cold Destroy & Recreate on Every Tab Switch (`App.js`):**
   - Switching `viewMode` unmounts the previous tab and mounts the next tab from scratch synchronously — recreating Lightweight Charts canvases, recalculating 500-candle indicators, re-fetching Screener/Confluence/OrderBook REST calls, and compiling hundreds of MUI v7 CSS-in-JS `sx` objects on the main thread.
   - Tab clicks do not currently use React 19 `startTransition`, so the UI freezes until the entire new tab finishes mounting.
3. **Unvirtualized Large DOM Tables + SVG Sparklines (`MarketData.js` & `Sidebar` Watchlist):**
   - Rendering hundreds of coin rows, inline SVG sparklines, and Autocomplete option lists at once creates thousands of DOM nodes that recalculate styles on every tick.
4. **Excessive Stacked `backdrop-filter: blur(16px–20px)` Layers:**
   - Having 10–20 simultaneous `backdrop-filter: blur()` glass cards on screen forces heavy GPU compositor texture copies during tab switches and scrolling.
5. **Single-Process Backend Event Loop (`backend/server.js`):**
   - One Node.js process currently handles upstream WebSocket parsing, Top-100 Screener kline fetches, SQLite queries, TA computation, and all HTTP `/api/v1/*` + `/ws` client traffic on a single CPU core.

---

# PART B — API Gateway & Multi-Worker Load Balancing Plan

```mermaid
flowchart TD
    Browser["React 19 Frontend (Instant Tab UI)"]
    Edge["API Gateway Layer (Nginx / Node Gateway :5000)\n• Single Entry Point (/api/v1/* & /ws)\n• Micro-Cache (Tickers/Screener/Confluence)\n• Auth Session & Rate-Limit Shield\n• Gzip/Brotli + Circuit Breaker"]
    LB["Load Balancer (Round-Robin / Least-Conn)"]
    Coord["Primary Stream & 24/7 Engine Process\n• 1 Shared Exchange WS Upstream\n• 24/7 Paper Trade & Alert Engine\n• Broadcasts Live State via IPC / Shared Cache"]
    W1["API Worker 1 (CPU Core 1)\nExpress + SQLite WAL Reader/Writer"]
    W2["API Worker 2 (CPU Core 2)\nExpress + SQLite WAL Reader/Writer"]
    WN["API Worker N (CPU Core N)\nExpress + TA Worker Pool"]
    DB[("Local SQLite WAL DB\nbackend/data/eclipvion.db")]

    Browser --> Edge
    Edge --> LB
    LB --> W1
    LB --> W2
    LB --> WN
    Coord <-->|"IPC Shared Memory / Tickers Bus"| W1
    Coord <-->|"IPC Shared Memory / Tickers Bus"| W2
    Coord <-->|"IPC Shared Memory / Tickers Bus"| WN
    Coord --> DB
    W1 --> DB
    W2 --> DB
    WN --> DB
```

### 1. Dedicated API Gateway Layer (`backend/src/gateway/apiGateway.js` + `frontend/nginx.conf`)
Acts as the fast front door in front of all microservices/routes (`/api/v1/auth`, `/api/v1/market`, `/api/v1/intel`, `/api/v1/screener`, `/api/v1/portfolio`, `/api/v1/alerts`, `/api/v1/account`):
- **In-Memory Hot Response Micro-Cache (`ETag` + `Stale-While-Revalidate`):**
  - Caches serialized JSON bytes for hot read routes (`/api/v1/market/tickers` `500ms` TTL, `/api/v1/screener/snapshot` `2s` TTL, `/api/v1/screener/confluence/:symbol` `5s` TTL, `/api/v1/market/exchange-info` `10m` TTL).
  - Result: When switching tabs, API responses return pre-serialized JSON in **`< 1–2ms`** without re-running JSON serialization or upstream fetches!
- **Request Coalescing (In-Flight Deduplication):**
  - If 5 components/clients request `/api/v1/screener/snapshot` or `/api/v1/market/klines?symbol=BTCUSDT&interval=1h` at the same millisecond, only **1** computation runs and all 5 share the result.
- **Centralized Gateway Middleware Pipeline:**
  - Request ID tracing (`X-Request-Id`), response time header (`X-Response-Time`), route-specific timeouts, tiered rate limiting (stricter on `/auth/*` OTP routes, generous on cached `/market/*`), and central session token verification (`req.user`).

### 2. Multi-Core Load Balancing (2 Modes — Local Node Cluster & Docker Nginx)
- **Mode 1 — Local Multi-Core Cluster (`backend/cluster.js` via `npm run start:cluster`):**
  - Uses Node.js built-in `node:cluster` across CPU cores (`os.cpus().length`, default `2–4` workers so local PC stays cool):
    - **Primary Coordinator:** Maintains **one single upstream exchange WebSocket** (respecting the strict 1-socket exchange rule so Binance never rate-limits your IP!) and runs the 24/7 `paperTrade.engine` + `screener.service`, fanning out normalized market snapshots to workers over fast local IPC.
    - **Load-Balanced HTTP/WS API Workers (`Worker 1..N`):** Share port `5000` via OS/cluster round-robin load balancing, serving `/api/v1/auth/*`, `/api/v1/portfolio/*`, `/api/v1/account/report`, and `/api/v1/market/*` in parallel across multiple CPU cores!
  - **SQLite WAL Concurrency:** `PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;` allows concurrent reads across all workers simultaneously without locking.
- **Mode 2 — Docker / Production Nginx Upstream Load Balancing (`docker-compose.yml` + `frontend/nginx.conf`):**
  - Configures an Nginx `upstream backend_gateway_pool` with `least_conn`, `keepalive 32`, automatic passive health failover (`max_fails=2 fail_timeout=5s`), and WebSocket connection pooling across multiple backend instances.

---

# PART C — Frontend Instant Tab-Switching Optimization Plan (`< 16ms` Click Response)

1. **Split `MarketStreamContext` into Static/Status vs High-Frequency Ticker Store (`useSyncExternalStore`):**
   - Stop re-rendering `<App />` every 300ms!
   - Move `tickersMap` into a lightweight external store (`marketTickerStore.js`) with selector hooks:
     - `useCoinTicker(symbol)` -> **only** re-renders when *that single coin's* price changes!
     - `useMacroSummary()` -> throttled to `1.5s` for the top navbar macro strip.
     - `<App />` and inactive components drop from **200+ re-renders/minute to ~0 unnecessary re-renders**!
2. **Non-Blocking Tab Transitions (`React.startTransition`) + Code Splitting (`React.lazy`) + View Keep-Alive:**
   - Lazy-load heavy views (`TradingAnalysis`, `TradingCalculator`, `PortfolioView`, `AlertsModal`, `CommandPalette`) with background preloading right after initial paint (`requestIdleCallback`), shrinking initial JS parse time.
   - Wrap tab & sub-tab clicks in `startTransition` + show instant active tab highlight on mouse-down (`0ms` visual response).
   - Keep mounted heavy views alive (`display: none` / cached state option for visited tabs) OR cache their last computed state (`analysisCache`, `screenerCache`, `confluenceCache`) in memory so switching back to `Dashboard`, `Analytics`, or `Portfolio` is **instant (`0ms` network wait, `0` chart flicker)**!
3. **Table Pagination / Windowed Rendering (`MarketData.js` & `CommandPalette`):**
   - Render visible `50` coins per page (with instant `Load More` / virtualized scroll) instead of mounting 400+ heavy table rows + 400 SVG polylines at once while still searching/sorting across all 400+ pairs in memory.
4. **GPU Compositor Optimization:**
   - Replace nested `backdrop-filter: blur(16px)` on inner cards/rows with crisp high-contrast semi-opaque surfaces, keeping `backdrop-filter` only on the top `AppBar` and modals — eliminating scroll/tab-switch frame drops on laptops and phones.

---

# PART D — Backend Virtual Accounts, 6-Digit Verification Code (OTP) & Downloadable Account Reports

### 1. Local SQLite Account Schema (`backend/src/db/sqlite.js`)
All user accounts and trading data are persisted in `backend/data/eclipvion.db`:
- **`users` table:** `id`, `username` (unique), `display_name`, `email` (unique), `password_hash` (`crypto.scryptSync`), `password_salt`, `is_verified` (`0/1`), `starting_balance_usdt`, `created_at`, `last_login_at`.
- **`verification_codes` table:** `id`, `user_id`, `email`, `purpose` (`'signup_verify' | 'password_reset'`), `code_hash` (`SHA-256` of 6-digit OTP), `attempts` (max 5), `expires_at` (10-min TTL), `consumed_at`, `created_at`.
- **`user_sessions` table:** `token_hash` (`SHA-256`), `user_id`, `user_agent`, `ip_address`, `expires_at` (30 days), `created_at`.
- **Per-User Data Isolation:** Add `user_id TEXT NOT NULL DEFAULT 'default'` + indexes to `wallets`, `orders`, `positions`, `trades_journal`, `equity_snapshots`, `alerts`, and `user_preferences`.
  - **Benefit:** Whenever a user returns tomorrow or next month and logs in, their exact virtual balance, open positions, limit orders, TP/SL triggers, alerts, and trade history load directly from your local SQLite DB! (Guest Demo `'default'` mode also remains available for quick tryout.)

### 2. Custom Zero-Cost 6-Digit Verification Code (OTP) Engine (`otpService.js` — Zero Paid Services, Zero Extra Packages)
- **Primary Default — Custom Built-In Instant OTP (`$0.00`, 100% Self-Contained):**
  - Generates a cryptographically secure 6-digit code via Node's built-in `crypto.randomInt(100000, 1000000)` with SHA-256 hashed SQLite storage, 10-minute expiry, and 5-attempt brute-force lock.
  - Delivers the code via a **Custom In-App Security Notification Banner / Simulated Inbox Drawer** + backend terminal log (plus a 1-time ** Master Recovery Key** shown on signup so a user can always recover their password for `$0` without needing any SMS/email provider!).
- **Optional Bonus — Free Personal Gmail App-Password Relay (`$0.00`, Built-In `node:tls`):**
  - If you ever want emails sent to real inboxes at `$0` cost, drop your personal free Gmail + App Password into `backend/.env` — uses a lightweight custom `node:tls` SMTP sender with **zero** paid services or external dependencies.

### 3. Auth & Account Report APIs (`/api/v1/auth/*` & `/api/v1/account/*`)
- `POST /api/v1/auth/register` — Create account (`username`, `displayName`, `email`, `password`, `startingBalanceUsdt`: `$1k / $5k / $10k / $50k / Custom`) + dispatch 6-digit OTP.
- `POST /api/v1/auth/verify-code` — Verify 6-digit OTP -> activate account -> initialize SQLite virtual wallet -> return `sessionToken`.
- `POST /api/v1/auth/resend-code` — Resend OTP (60s cooldown).
- `POST /api/v1/auth/login` — Login with Email/Username + Password -> restore full SQLite portfolio, alerts & preferences.
- `POST /api/v1/auth/forgot-password` & `POST /api/v1/auth/reset-password` — Reset password via 6-digit OTP.
- `GET /api/v1/auth/me` & `POST /api/v1/auth/logout` — Session validation & logout.
- `POST /api/v1/account/claim-guest-data` — Optional 1-click import of Guest Demo trades into the user's new account.
- **`GET /api/v1/account/report?range=7d|30d|all&format=pdf-html|csv|json`** — Generates complete **Virtual Trading Account Statement** (Account Holder Info, Starting vs Current Equity, Net Realized & Unrealized PnL, Win Rate %, Profit Factor, Best/Worst Trade, Equity Curve SVG, Open Positions, and Full Closed Trade Ledger, clearly watermarked `SIMULATED VIRTUAL ACCOUNT STATEMENT`).

---

# PART E — Phased Implementation Roadmap (Execute Step-by-Step After Approval)

| Phase | Scope | Pass Criteria |
| :--- | :--- | :--- |
| **Phase P1 — Frontend Speed & Instant Tabs** | Selector-based `marketTickerStore` (`useCoinTicker`), `React.startTransition` + keep-alive/lazy views, 50-row windowed Screener pagination, GPU blur budget | Tab switching feels instant (`< 16–50ms`); `<App />` no longer re-renders every 300ms; `0` build warnings |
| **Phase P2 — API Gateway & Multi-Core Load Balancer** | `apiGateway.js` response micro-cache + in-flight coalescing + `backend/cluster.js` (1 Stream Coordinator + N Load-Balanced API Workers) + Nginx `least_conn` pool | Hot API endpoints respond in `< 5ms`; cluster & gateway unit tests pass |
| **Phase P3 — SQLite Virtual Accounts + 6-Digit OTP** | `users`, `verification_codes`, `user_sessions` + `user_id` scoping across `paperTrade.engine` & `alertPush.service` + Dual-Mode OTP (`SMTP` + Local Dev fallback) | Full signup -> 6-digit OTP verify -> login -> isolated multi-user 24/7 paper trading verified via `node:test` |
| **Phase P4 — Account UI & Downloadable Statement Report** | `AuthContext.js`, `VirtualAccountModal.js` (Sign Up / OTP / Login / Reset), Navbar Account Switcher, and 1-click PDF/Print Statement + CSV + JSON Account Report | Returning user sees all saved DB data immediately; Account Report exports cleanly; `0` build errors/warnings |
