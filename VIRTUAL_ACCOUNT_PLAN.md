# VIRTUAL_ACCOUNT_PLAN.md — Eclipvion Trade Backend Virtual Account, OTP Verification & Account Statement Report Plan

> **Purpose:** Add a complete, persistent **Backend Virtual Paper-Trading Account System** stored in the local `node:sqlite` database (`backend/data/eclipvion.db`), complete with **6-Digit Verification Code (OTP)** verification, session authentication, per-user isolated virtual wallets/positions/journals/alerts, and **1-Click Downloadable Account Statement Reports (PDF / HTML / CSV / JSON)** — while keeping the platform **100% Free-Only, Zero Paid APIs, and Educational Paper-Trading Only**.

---

## 1. Core Goals & User Benefits

1. **Persistent Local Backend Accounts (`node:sqlite`):**
   - Users register and log in against your Backend Gateway (`/api/v1/auth/*`), storing all data inside your local SQLite WAL database (`backend/data/eclipvion.db`).
   - Whenever a user comes back later (even after closing the browser, clearing cache, or opening from another browser/tab), logging into their account immediately restores their **Virtual USDT Wallet**, **Open Paper Positions**, **Pending Limit Orders**, **24/7 TP/SL/Liquidation history**, **Price/RSI Alerts**, **Favorites**, and **Calculator Templates**.
2. **6-Digit Verification Code (OTP) Flow (100% Free):**
   - Supports **Dual-Mode Free OTP Delivery**:
     - **Mode 1 — Real Email OTP (Optional Free SMTP):** Configure any free SMTP in `backend/.env` (e.g., Gmail App Password `smtp.gmail.com`, Outlook, or Brevo free tier via `nodemailer`) to send a formatted 6-digit verification email on Sign-Up and Password Reset.
     - **Mode 2 — Zero-Config Local/Dev Instant Code (Automatic Fallback):** If no SMTP credentials are set in `backend/.env`, the backend logs the 6-digit OTP in the server console AND returns a `devVerificationCode` preview banner in local `127.0.0.1` mode so you can test and verify accounts out-of-the-box with zero external setup!
3. **Full Multi-User Isolation on 24/7 Paper Engine:**
   - Every user account has its own isolated virtual balance (customizable starting capital on signup: `$1,000`, `$5,000`, `$10,000`, `$50,000`, or custom), open positions, resting limit orders, trade journal, and equity curve snapshots.
   - The backend's 24/7 `paperTrade.engine.js` evaluates Limit fills, Take-Profit, Stop-Loss, and Liquidations across **all active user accounts** simultaneously on live exchange price ticks and broadcasts user-scoped WebSocket updates (`portfolio:events`).
4. **Downloadable Account Performance & Ledger Report (PDF / Print-Ready Statement + CSV + JSON):**
   - Users can download a comprehensive **Virtual Trading Account Statement** at any time (filtered by `All Time`, `Last 7 Days`, `Last 30 Days`, or custom date range) containing:
     - Account Holder Details (`Username`, `Email`, `Account ID`, `Verified Badge`, `Created Date`, `Report Timestamp`)
     - Executive Summary (`Initial Deposit`, `Top-Ups`, `Available Balance`, `Locked Margin`, `Live Unrealized PnL`, `Net Realized PnL`, `Total Virtual Equity`, `Total Return %`)
     - Performance Metrics (`Total Closed Trades`, `Win Rate %`, `Wins vs Losses`, `Profit Factor`, `Avg Win`, `Avg Loss`, `Best Trade`, `Worst Trade`, `Total Simulated Fees Paid`)
     - Visual Equity Curve Chart + Current Open Positions Snapshot + Complete Itemized Closed Trade Ledger
     - Clear **`SIMULATED PAPER TRADING ACCOUNT STATEMENT — NOT REAL FUNDS`** watermark.

---

## 2. Database Schema Upgrade (`backend/src/db/sqlite.js`)

All tables live inside `backend/data/eclipvion.db` using safe `CREATE TABLE IF NOT EXISTS` and non-destructive `ALTER TABLE` column migrations so existing `'default'` guest data is preserved:

### 2.1 New Tables
```sql
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,                  -- e.g. 'usr_9f8a...'
  username TEXT UNIQUE NOT NULL,        -- normalized lowercase e.g. 'ali_trader'
  display_name TEXT NOT NULL,
  email TEXT UNIQUE NOT NULL,           -- normalized lowercase email
  password_hash TEXT NOT NULL,          -- Node built-in crypto.scryptSync hash
  password_salt TEXT NOT NULL,
  is_verified INTEGER NOT NULL DEFAULT 0,
  starting_balance_usdt REAL NOT NULL DEFAULT 10000,
  created_at INTEGER NOT NULL,
  last_login_at INTEGER
);

CREATE TABLE IF NOT EXISTS verification_codes (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  email TEXT NOT NULL,
  purpose TEXT NOT NULL,                -- 'signup_verify' | 'password_reset' | 'login_2fa'
  code_hash TEXT NOT NULL,              -- SHA-256 hash of 6-digit numeric code
  attempts INTEGER NOT NULL DEFAULT 0,  -- max 5 attempts per code
  expires_at INTEGER NOT NULL,          -- 10-minute TTL
  consumed_at INTEGER,
  created_at INTEGER NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS user_sessions (
  token_hash TEXT PRIMARY KEY,          -- SHA-256 hash of opaque session token
  user_id TEXT NOT NULL,
  user_agent TEXT,
  ip_address TEXT,
  expires_at INTEGER NOT NULL,          -- 30-day sliding/fixed session expiry
  created_at INTEGER NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);
```

### 2.2 Multi-User Scoping on Existing Tables
- **`wallets`:** Primary key `id` stores `user_id` (`'default'` for unauthenticated Guest Demo mode, or `'usr_...'` for logged-in accounts).
- **`orders`, `positions`, `trades_journal`, `equity_snapshots`, `alerts`:** Add `user_id TEXT NOT NULL DEFAULT 'default'` + composite index `(user_id, status)` / `(user_id, executed_at DESC)`.
- **`user_preferences`:** Scope keys per user (`user_id` + `key`, e.g., `usr_123:favorites`, `usr_123:calcTemplates`).

---

## 3. Backend REST API & WebSocket Design

### 3.1 Auth & Verification Endpoints (`/api/v1/auth`)
| Endpoint | Method | Purpose |
| :--- | :--- | :--- |
| `/api/v1/auth/register` | `POST` | Creates unverified user (`username`, `displayName`, `email`, `password`, `startingBalanceUsdt`), generates 6-digit OTP, sends email (or returns local dev preview if SMTP unconfigured). |
| `/api/v1/auth/verify-code` | `POST` | Validates `{ email, code, purpose }`, marks `is_verified = 1`, initializes user's SQLite virtual wallet (`startingBalanceUsdt`), and returns `{ sessionToken, user, portfolioSummary }`. |
| `/api/v1/auth/resend-code` | `POST` | Rate-limited (60s cooldown) regeneration & delivery of 6-digit verification code. |
| `/api/v1/auth/login` | `POST` | Verifies `{ emailOrUsername, password }` via timing-safe `crypto.scryptSync`; if unverified, prompts OTP screen; if verified, issues `sessionToken` and returns full saved account state. |
| `/api/v1/auth/forgot-password` | `POST` | Sends 6-digit `'password_reset'` OTP code to registered email. |
| `/api/v1/auth/reset-password` | `POST` | Verifies reset OTP + sets new password hash & revokes old sessions. |
| `/api/v1/auth/me` | `GET` | Validates `Authorization: Bearer <sessionToken>` (or `x-session-token`) and returns `{ user, wallet, stats }`. |
| `/api/v1/auth/logout` | `POST` | Deletes active session row from `user_sessions`. |

### 3.2 Account Data, Sync & Report Endpoints (`/api/v1/account` & `/api/v1/portfolio`)
| Endpoint | Method | Purpose |
| :--- | :--- | :--- |
| `/api/v1/portfolio/*` | `ALL` | Automatically resolves `req.user.id` from `sessionToken` (or falls back to `'default'` Guest mode when not logged in). |
| `/api/v1/account/claim-guest-data` | `POST` | Optional 1-click import of local browser / guest demo trades into the newly created verified user account. |
| `/api/v1/account/report` | `GET` | Query `?from=<ms>&to=<ms>&format=json|csv|html`: returns complete structured account report data, CSV ledger, or print-ready dark/light Account Statement HTML (for 1-click PDF export). |

### 3.3 WebSocket User Scoping (`/ws`)
- Clients pass `{ op: 'auth', sessionToken }` (or `?sessionToken=...` on connect) over the single shared WebSocket.
- `portfolio:events` and `alerts:events` broadcast only to sockets matching `event.userId` (or `'default'` for guest sockets).

---

## 4. Frontend UX & Components Plan

1. **`AuthContext.js` (`frontend/src/context/AuthContext.js`):**
   - Stores `sessionToken` in `localStorage` (`eclipvion_session_token_v1`), auto-hydrates `/api/v1/auth/me` on app startup, and injects `x-session-token` into `backendPaperDriver`, `AlertsContext`, and `sync/preferences`.
   - Seamless Guest Mode: users can explore charts and even try Guest Demo mode immediately, or click **"Sign In / Create Virtual Account"** in the Top Navbar, Sidebar Wallet widget, or Portfolio banner.
2. **`VirtualAccountModal.js` (`frontend/src/components/Auth/VirtualAccountModal.js`):**
   - Clean step-by-step glassmorphic modal:
     - **Tab 1 — Sign In:** Email or Username + Password -> instant restore of all saved SQLite data.
     - **Tab 2 — Create Virtual Account:** Username, Display Name, Email, Password, Starting Virtual Balance (`$1k / $5k / $10k / $50k / Custom`).
     - **Step 2 — 6-Digit OTP Verification Screen:** 6-box code input, countdown timer, *"Resend Code"*, and clear indicator showing whether the code was emailed via SMTP or displayed in Local Dev Mode.
     - **Forgot Password Flow:** Request 6-digit reset OTP -> enter OTP + new password.
3. **Account Profile Pill & Report Exporter (`PortfolioView.js` & `frontend/src/utils/accountReportExporter.js`):**
   - Top of `PortfolioView.js` shows logged-in user badge (`@username • Verified Virtual Account • Saved in SQLite`) or a prompt to create an account so data is permanently tied to their profile.
   - New **"Download Account Report"** button menu in `PortfolioView.js`:
     - **Download PDF Statement** (generates a clean, multi-section A4 Account Statement with KPI summary, Equity Curve SVG, Open Positions, and Closed Trade Ledger via print/PDF view)
     - **Download Full CSV Ledger**
     - **Download Full JSON Backup**

---

## 5. Step-by-Step Execution Order (Upon User Approval)

1. **Phase VA-1 — SQLite Schema, OTP Mailer & Auth API (`backend/`):**
   - Add `users`, `verification_codes`, `user_sessions` + `user_id` column migrations in `sqlite.js`.
   - Build `otpMailer.service.js` (optional `nodemailer` SMTP + zero-config local console/dev preview fallback) and `auth.service.js` / `auth.routes.js`.
2. **Phase VA-2 — Multi-User Paper Engine & Account Report API (`backend/`):**
   - Scope `paperTrade.engine.js`, `alertPush.service.js`, `portfolio.routes.js`, `sync.routes.js`, and `clientHub.js` by `userId` (`'default'` fallback intact).
   - Build `GET /api/v1/account/report` (`json`, `csv`, `html`) and write automated `node:test` tests (`backend/tests/virtualAccounts.test.js`).
3. **Phase VA-3 — Frontend Auth Modal, Session Sync & PDF/CSV Account Report (`frontend/`):**
   - Build `AuthContext.js`, `VirtualAccountModal.js` (Sign Up -> 6-Digit OTP -> Login -> Reset), Navbar/Sidebar account switcher, and `accountReportExporter.js` in `PortfolioView.js`.
   - Verify `node --test backend/tests/*.test.js` + `npm --prefix frontend run build` (`0` errors, `0` warnings).
