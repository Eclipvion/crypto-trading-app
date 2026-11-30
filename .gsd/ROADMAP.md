# ROADMAP.md — Eclipvion Trade (v2 Master Execution)

| Phase | Scope | Status |
| :--- | :--- | :--- |
| **Phase 0** | GSD Spec (`FINALIZED`), Pre-Implementation Audit Report & Dead-File Cleanup | Done |
| **Phase 1 + B1** | Shared Verified `taEngine.js` + `exchangeFilters.js` + Backend Market Gateway (`ws` + REST failover) + Frontend `MarketStreamContext` + Real Data Across All Existing Views | Done |
| **Phase 2A + 2B** | Pro Charting Workspace (13 Timeframes, 500+ Candles, Heikin-Ashi/Line/Area, Overlays, Synced RSI/MACD Sub-panes, Set-on-Chart, Multi-Chart Grid, PNG Export) | In Progress |
| **Phase 3 + B2** | Market Intelligence (`U`/`u`/`lastUpdateId` Order Book Sync, Depth Chart, `@aggTrade` Large Trades, Public `fapi` Futures Dashboard) | In Progress |
| **Phase 4 + B3** | Paper Trading Engine (`storage.js` IndexedDB <-> SQLite `better-sqlite3`, 24/7 Limit/TP/SL/Liquidation/Fees, Active `WalletBalance`, `Portfolio` & Trade Journal) | Pending |
| **Phase 5 + B4** | Volume Treemap Heatmap, Top-100 Screener Worker, 5-TF Confluence Matrix, Closed-Tab VAPID Web Push Alerts, `Ctrl+K` Command Palette & Saved Templates | Pending |
| **Phase 6 + B5** | Docker Nginx Single-Origin Reverse Proxy, Full Test Suite, Build & Live Endpoint Verification | Pending |
