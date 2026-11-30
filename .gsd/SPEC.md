# SPEC.md — Eclipvion Trade (v2 Free-Only Full-Stack Platform)

**Status: FINALIZED**  
**Canonical Plan:** `PROJECT_PLAN.md`

---

## 1. Goal

Deliver a 100% real-data, zero-cost, key-less cryptocurrency market analysis and paper-trading terminal across React (`frontend/`) and Node.js (`backend/`), adhering strictly to all 15 sections of `PROJECT_PLAN.md`.

## 2. Non-Negotiable Constraints

1. **Free & Key-less Only:** Zero paid APIs, zero subscriptions, zero API keys, zero CoinGecko, zero Coinlore.
2. **Real Market Data Only:** Every displayed price, candle, indicator, order book level, trade, and futures metric must come from real exchange data (`Binance -> Binance Vision -> Bybit V5 -> OKX V5`). If unavailable, render explicit `Loading` or `Unavailable` states — never fabricate values or show Market Cap.
3. **Single Stream Per Layer:** One multiplexed upstream WebSocket on Backend (`upstreamManager.js`) and one shared stream context on Frontend (`MarketStreamContext.js`). Zero per-component `setInterval` ticker pollers.
4. **Dual-Mode Resilience:** Frontend connects to Backend (`ws://localhost:5000/ws` + `/api/v1/*`) as Tier-0 when `backend/` is running, and automatically falls back to direct browser providers (`Binance -> Vision -> Bybit -> OKX -> Stale Cache`) when `backend/` is offline.
5. **Verified Shared Math:** Identical pure-JS `taEngine.js` and `exchangeFilters.js` (`decimal.js`) shared between Frontend and Backend and verified by automated unit tests.
6. **Realistic Paper Simulator:** `$10,000 USDT` virtual wallet backed by `storage.js` (`LocalIndexedDbDriver` <-> SQLite `BackendSyncDriver`), enforcing `tickSize`, `stepSize`, `minNotional`, Maker/Taker fees, and 24/7 Limit/TP/SL/Liquidation execution.
7. **Honest Attribution:** Display active provider, real connection state, measured latency, `lastUpdatedAt` timestamps, and simulator/non-financial-advice disclaimers.
