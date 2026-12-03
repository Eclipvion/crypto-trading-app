# ROADMAP.md — Eclipvion Trade (v2 + Virtual Accounts & Gateway Execution)

| Phase | Scope | Status |
| :--- | :--- | :--- |
| **Phase 0–6 & B1–B5** | Core Real-Data Stream Hub, Verified TA Engine, Pro Charting, Order Book & Futures Intel, Paper Engine, Heatmap/Screener/Confluence, VAPID Alerts, Palette, Share Cards & Docker | Done |
| **Phase P1** | Frontend Instant Tab Speed (`marketTickerStore` `useSyncExternalStore`, `startTransition` + Keep-Alive Lazy Views, Screener Windowing, GPU Blur Budget) | Done |
| **Phase P2** | Custom Zero-Cost API Gateway (`apiGateway.js` Micro-Cache + Request Coalescing) & Multi-Core Load Balancing (`backend/cluster.js` + Nginx `least_conn`) | In Progress |
| **Phase P3** | SQLite Virtual Accounts (`users`, `verification_codes`, `user_sessions`), Custom 6-Digit OTP Engine, Multi-User 24/7 Engine & Account Report API | Pending |
| **Phase P4** | Frontend Virtual Account Auth UI (Sign Up / 6-Digit OTP / Login / Recovery) & 1-Click PDF/CSV/JSON Account Statement Report | Pending |
