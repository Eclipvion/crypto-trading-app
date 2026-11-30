# AUDIT_REPORT.md — Phase 1 Pre-Implementation Audit

**Date:** 2026-11-30  
**Scope:** Full audit of `frontend/src/`, `backend/`, and root files prior to Phase 1 code changes.

---

## 1. Duplicate Polling & Uncoordinated API Calls Found

| File | Current Polling / Fetch | Issue | Action |
| :--- | :--- | :--- | :--- |
| `frontend/src/App.js` | `PriceTicker` polls `api/v3/ticker/24hr` every `10s`; `App` polls `api.coinlore.net`, `api.alternative.me`, `cloudflare-eth.com` every `30s`; fetches `exchangeInfo` on mount. | Downloads full 2.5 MB 24hr ticker array repeatedly; uses Coinlore Market Cap (forbidden by v2 Rule 4/16). | Route `exchangeInfo` and tickers through `MarketStreamContext`; replace Coinlore/Gas navbar with real 24h USDT Market Volume, Breadth, BTC Volume Share & Provider Status badge. |
| `frontend/src/components/Sidebar/Sidebar.js` | Polls `api/v3/ping` every `10s`. | Separate ping loop disconnected from stream state. | Read real measured stream latency & active provider state from `MarketStreamContext`. |
| `frontend/src/components/Sidebar/MarketSummary/MarketSummary.js` | Polls `api/v3/ticker/24hr` every `30s`. | Duplicate 2.5 MB download. | Compute advancers/decliners directly from shared `MarketStreamContext` tickers. |
| `frontend/src/components/Sidebar/WatchlistPanel/WatchlistPanel.js` | Polls `api/v3/ticker/24hr` every `10s`. | Duplicate 2.5 MB download. | Read favorite coin prices directly from `MarketStreamContext`. |
| `frontend/src/components/MarketData/MarketData.js` | Polls `ticker/24hr` every `20s`, `ticker/24hr?symbol=` every `5s`, and `exchangeInfo` fallback. | Duplicate requests; inconsistent tick timing vs Watchlist/Header. | Consume shared tickers, selected ticker, klines, and `taEngine` from `MarketStreamContext`. |
| `frontend/src/components/TradingAnalysis/TradingAnalysis.js` | Polls `ticker/24hr` every `15s` and `ticker/24hr?symbol=` every `2s`. | Duplicate requests; scales 24hr high/low by arbitrary `scale` multiplier per timeframe. | Consume shared tickers + real timeframe klines from `MarketStreamContext`. |
| `frontend/src/components/TradingAnalysis/TechnicalTab.js` | Polls `/api/v3/klines?limit=120` every `15s`. | Only 120 candles (insufficient for EMA 200); HTTP polling instead of live `@kline` WS. | Use 500-candle cache + live `@kline_<tf>` stream from `MarketStreamContext`. |
| `frontend/src/components/TradingCalculator/TradingCalculator.js` | Polls `ticker/24hr` every `15s` and `ticker/24hr?symbol=` every `2s`. | Duplicate 2.5 MB download. | Read tickers, live symbol price, and `exchangeInfo` filters from `MarketStreamContext`. |

---

## 2. Simulated, Hardcoded, or Hash-Based Values Found

| File | Simulated / Invented Logic | Replacement |
| :--- | :--- | :--- |
| `MarketData.js` | `renderSparkline` (`Math.sin` noise), `getTechnicalAnalysis` (`Math.sin(seed)` buy/sell counts), `getMarketCap` (hardcoded `$1.34T` / hash multiplier), `getMarketDominance` (hardcoded/hash), `getOrderBookSpread` (hash `%`), `getFundingRate` (hash `%`), `getTABreakdown` (hash RSI/MACD/Pivots). | Remove Market Cap & Dominance; compute real RSI/MACD/EMA/Pivots/Summary from 500 real klines via `taEngine.js`; fetch real Spread from Order Book depth and real Funding Rate from `fapi` (or show `Unavailable`); build real sparklines from kline closes. |
| `TradingAnalysis.js` | Multiplies 24h ticker `highPrice`, `lowPrice`, `volume`, `priceChangePercent` by `scale` (`0.15`..`1.35`) and fabricates `ma20/50/100/200 = last * (1 - ...)`. | Compute real timeframe high/low/open/change/ATR/MAs/Pivots from actual timeframe klines via `taEngine.js`. |
| `TechnicalTab.js` | Simulated fallback candles (`Math.sin`), `baseBuy`/`baseSell` from `priceChangePercent`, `rsi = 50 + change * 2.5`, fake spread (`resistance - support`), fake funding (`change * 0.0025`). | Compute all gauge counts, MAs, RSI, ATR, Pivots, and Fibonacci levels from real 500-candle `taEngine.js` output + real depth/fapi metrics. |
| `IndicatorsTab.js` | Approximates RSI, StochRSI, MACD, CCI, ADX, MFI, Williams %R, SAR, VWAP, Ichimoku, CMF, SuperTrend, OBV, Bollinger from single 24h ticker % change. | Wire every single indicator to real `taEngine.js` output computed on >= 500 historical candles (returning `null` / `Insufficient data` if history is short). |
| `PatternsTab.js` | `setTimeout(..., 1500)` fake scanner checking 3 simple 24h ratios. | Scan real multi-candle swing highs/lows and candlestick formations in `taEngine.js` (`Engulfing`, `Hammer`, `Shooting Star`, `Doji`, `Double Bottom`, `Double Top`, `Bullish Flag`, `Rising/Falling Wedge`). |
| `PredictionsTab.js` | Uses `Math.sin(coin.price)` scenario targets and ticker-derived RSI/CMF/ADX. | Replace synthetic `Math.sin` projections with transparent **Statistical ATR Volatility Envelope & Historical Regression Range Simulator** driven by real `taEngine` (`ATR 14`, `RSI 14`, `ADX 14`, `CMF 20`, linear regression slope), clearly labeled as statistical scenario modeling (not price guarantees). |
| `WalletBalance.js` | Hardcoded `$14,845.50 USDT` and `+$284.12 (+1.95%)` static SVG. | Wire to real Paper Trading Wallet (`$10,000.00 USDT` default, live equity, unrealized/realized PnL, equity sparkline). |

---

## 3. Confirmed Unused / Legacy Files for Safe Removal

Verified via codebase-wide import search (`Select-String`):
1. `frontend/src/components/PositionDetails/PositionDetails.js` & `PositionDetails.css` — **0 imports** anywhere in `frontend/src/` (superseded by `CalculatorSummaryCard.js`).
2. `frontend/src/components/TradingInputs/TradingInputs.js` & `TradingInputs.css` — **0 imports** anywhere in `frontend/src/` (empty placeholder).
3. `clean_css.py` (root) — One-off hardcoded-path Python script (`c:\Users\Ability-Admin\...`), unused by build or runtime.
4. `.gitignore` (root) — Contains corrupted UTF-16 spaced bytes at EOF (`f o l d e r _ n a m e /`). Rewrite as clean UTF-8.
