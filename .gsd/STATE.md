# STATE.md — Session Memory

## Current Position
- **Active Phase:** Phase 0 -> Phase 1 + B1
- **Spec Status:** `FINALIZED` (`.gsd/SPEC.md`)
- **Audit Report:** Completed (`.gsd/AUDIT_REPORT.md`)

## Key Architectural Decisions
- **Zero Paid / Zero Keys:** `Binance Spot/fapi -> Binance Vision Mirror -> Bybit V5 -> OKX V5`.
- **Dual-Mode Frontend:** `MarketStreamContext` probes `http://localhost:5000/api/v1/health` first (`backendProvider.js`), automatically degrading to direct browser streaming (`binanceProvider` -> `bybitProvider` -> `okxProvider`) when backend is offline.
- **Shared Pure-JS Modules:** `taEngine.js`, `exchangeFilters.js`, and `coinCategories.json` mirrored between `backend/src/shared/` and `frontend/src/utils/` + `frontend/src/data/`.
- **Persistence:** `better-sqlite3` (WAL mode) in `backend/data/eclipvion.db` paired with `IndexedDB` + `localStorage` in `frontend/src/services/storage.js`.
