# STATE.md — Session Memory

## Current Position
- **Completed:** Phase 0, Phase 1 + B1, Phase 2A + 2B, Phase 3 + B2, Phase 4 + B3, Phase 5 + B4 + Phase 7
- **Active Wave:** Wave 5 — Phase 6 + B5 (Docker Nginx Single-Origin Reverse Proxy, SQLite Volume Persistence & Full Empirical Live Endpoint Verification)

## Wave 4 Summary
- **Objective:** Build Top-100 volume-ranked Screener (`screener.service.js` & `screenerClient.js`), Bruls–Huizing–van Wijk squarified Volume Heatmap (`MarketHeatmap.js`), 5-Timeframe (`5m, 15m, 1h, 4h, 1d`) Confluence Matrix (`ConfluenceMatrix.js`), Self-Hosted VAPID Web Push + In-Tab Alerts (`alertPush.service.js`, `public/sw.js`, `AlertsContext.js`, `AlertsModal.js`), Security middleware (`API_TOKEN` & rate limiting), `Ctrl+K` Command Palette, Saved Calculator Templates, Shareable PNG Trade Cards (`shareCardExporter.js`), and Legal Attribution Footer.
- **Verification:**
  - `node --test backend/tests/*.test.js` -> `22/22 passed` (1.29s)
  - `npm --prefix frontend run build` -> `Compiled successfully` (0 errors, 0 warnings)
