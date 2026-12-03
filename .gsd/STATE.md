# STATE.md — Session Memory (Resumable Feature-Wise Checkpoints)

## Current Position
- **Completed:** Core v2 (`Phases 0–6 & B1–B5`), **Phase P1** (Frontend Speed & Instant Tab Switching)
- **Next Resumable Phase:** **Phase P2** — Custom Zero-Cost API Gateway (`backend/src/gateway/apiGateway.js`) & Multi-Core Cluster Load Balancer (`backend/cluster.js` + `frontend/nginx.conf`)
- **Remaining Phases:** `Phase P2` -> `Phase P3` (Backend SQLite Virtual Accounts + 6-Digit OTP + Multi-User Engine + Report API) -> `Phase P4` (Frontend Virtual Account Modal + OTP UI + Downloadable Statement Report)

## Phase P1 Checkpoint Summary
- Built `frontend/src/services/marketTickerStore.js` (`useSyncExternalStore` + `useCoinTicker`, `useThrottledMacro`, `useCarouselTickers`) and `useMarketStreamMeta()` in `MarketStreamContext.js` so `<App />`, `<Sidebar />`, `<MarketSummary />`, and `<WatchlistPanel />` no longer re-render every 300ms.
- Upgraded `frontend/src/App.js` with `React.lazy` code-splitting, idle background chunk preloading, `React.startTransition`, and Keep-Alive visited views (`< 16ms` instant switching between `Dashboard`, `Analytics`, `Trade Calc`, and `Portfolio`).
- Added Screener row windowing (`45` rows default + `+80 More / Show All`) in `MarketData.js` and trimmed nested GPU `backdrop-filter` blur layers.
