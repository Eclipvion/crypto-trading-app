# Eclipvion Trade — Crypto Trading Terminal

A responsive, real-time cryptocurrency trading terminal built with React and Material UI, featuring live market screening, interactive TradingView candlestick charts, technical indicators, multi-scenario price projections, and a 6-in-1 futures/spot trading calculator.

## Project Structure

```text
crypto-trading-app/
├── frontend/                              # React frontend application (active standalone app)
│   ├── src/
│   │   ├── components/
│   │   │   ├── Sidebar/                   # Responsive navigation rail, drawer, MarketSummary & Watchlist
│   │   │   ├── MarketData/                # Live coin overview, TA speedometer & screener tables
│   │   │   ├── TradingAnalysis/           # Technical chart, Patterns, Indicators & AI Predictions tabs
│   │   │   └── TradingCalculator/         # PnL, Risk/Position, Target Exit, DCA, Compound & Scale-Out tabs
│   │   ├── App.js                         # Root layout, theme, live macro navbar & scrolling price ticker
│   │   └── index.js                       # Application entry point
│   └── public/                            # Static assets & Lightweight Charts CDN
├── backend/                               # Node.js Express server (planned v2 — see PROJECT_PLAN.md)
│   ├── server.js                          # Starter Binance ticker proxy
│   └── package.json                       # Backend dependencies
└── PROJECT_PLAN.md                        # Unified Full-Stack Free-Only Master Build Plan (v2)
```

## Key Modules

### 1. Global Terminal Shell (`App.js` & `Sidebar/`)
- Live macro stats bar: Global Crypto Market Cap, Fear & Greed Index, Ethereum Gas Fees (Gwei), and Binance ping latency.
- Seamless horizontal live price ticker carousel.
- Adaptive navigation: full sidebar with Market Pulse & Starred Watchlist on large desktops, collapsible icon rail on medium laptops/tablets, and slide-out touch drawer on mobile screens.

### 2. Market Data & Screener (`MarketData/`)
- Real-time coin stats (24h price, change, high/low, quote volume, trade count, market cap, dominance, spread, funding rate).
- Interactive Technical Analysis gauge with RSI, MACD, and Support/Resistance breakdown.
- Multi-tab market screener (**Gainers**, **Losers**, **Hot**, **Strategy**) with 24h SVG sparklines and instant **BUY / SELL** handoff to the Trade Calculator.

### 3. Analytics Terminal (`TradingAnalysis/`)
- **Technical:** Live Binance OHLCV candlesticks (`lightweight-charts`) + EMA(9) + volume histogram, synced entry/exit price lines from the calculator, Fibonacci retracements, and Classic Pivot Points.
- **Patterns:** Automated chart formation scanner (*Bullish Flag*, *Double Bottom*, *Rising Wedge*) with target and invalidation levels.
- **Indicators:** Interactive Moving Averages, Oscillators, Ichimoku/SuperTrend, and Volatility alert monitor with strategy drawers.
- **Predictions:** 30-day Bullish / Base Case / Bearish SVG projection chart, leveraged ROI simulator, and AI Quant Forecast report ticket.

### 4. Trade Calculator Suite (`TradingCalculator/`)
- **PnL & Futures:** Spot & USDT Futures (up to 100x), exchange fee tiers (Binance, Bybit, OKX, MEXC), break-even & liquidation risk calculator.
- **Risk & Position Sizing:** Exact position size & margin from account capital, % risk tolerance, and Stop-Loss distance.
- **Target Exit Price:** Required exit price for a target ROI % or USD profit goal.
- **DCA Grid Averager:** Multi-tier dollar-cost averaging entry planner (up to 6 tiers).
- **Compound Growth:** Expected-value (EV) portfolio compounding roadmap across N trades.
- **Scaling Targets:** Multi-target partial take-profit scale-out calculator.

## Full-Stack Roadmap (v2 — 100% Free & Key-less)

The application currently runs standalone from the frontend. The complete **Frontend + Backend v2 Master Plan** (zero paid APIs, zero API keys, zero simulated market data) is maintained in a single file:

- **[PROJECT_PLAN.md](./PROJECT_PLAN.md)** — Covers the Frontend audit, centralized `MarketStreamContext` (`Backend Gateway -> Binance -> Vision Mirror -> Bybit -> OKX`), verified `taEngine.js` + Web Workers, Pro Lightweight Charts, Order Book & Futures intelligence, SQLite + `IndexedDB` 24/7 Paper Trading Engine, Heatmap/Screener, closed-tab VAPID Web Push alerts, Command Palette, and step-by-step phases.

## Getting Started (Frontend)

### Prerequisites
- Node.js (v18+) and npm

### Run Locally
```bash
cd frontend
npm install
npm start
```
Open `http://localhost:3000` in your browser.

### Production Build
```bash
cd frontend
npm run build
```
