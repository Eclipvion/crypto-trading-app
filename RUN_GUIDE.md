# RUN_GUIDE — Eclipvion Trade: Kaisay Run Karein (How to Run)

> Paper-trading simulator — educational only, not financial advice. No API keys needed anywhere.

## 0. Requirements
| Tool | Version | Check |
| :--- | :--- | :--- |
| Node.js | **24+** (backend needs built-in `node:sqlite`) | `node -v` |
| npm | 10+ | `npm -v` |
| Docker Desktop | optional | `docker -v` |

## 1. First-Time Setup (sirf ek baar)
```powershell
cd crypto-trading-app
cd backend
npm install
cd ..
cd frontend
npm install
cd ..
```
(PowerShell may `&&` use na karein — har command alag line pe.)

## 2. Mode A — Full Stack (Recommended)
**Terminal 1 — Backend (port 5000)**
```powershell
cd backend
npm start
```
*(High-speed Multi-Core Load-Balanced Cluster mode chalane ke liye: `npm run start:cluster`)*
Output: `[Eclipvion Market Gateway] HTTP & WS (/ws) listening on port 5000`

**Terminal 2 — Frontend (port 3000)**
```powershell
cd frontend
npm start
```
Browser: **http://localhost:3000** — top-right pill `LIVE • BACKEND` dikhega.

## 3. Mode B — Standalone (sirf Frontend)
```powershell
cd frontend
npm start
```
Backend ke baghair chalta hai (direct Binance → Vision → Bybit → OKX). Wallet browser IndexedDB may save hota hai. Closed-tab push alerts is mode may kaam nahi karte.

## 4. Mode C — Docker (single origin)
```powershell
docker compose up --build
```
Open **http://localhost:3000**. Nginx `/api` + `/ws` backend container ko forward karta hai. Data `./backend/data` may persist hota hai.
Stop: `docker compose down`

## 5. Production Build
```powershell
cd frontend
npm run build
```

## 6. Tests / Verification
```powershell
node --test backend/tests/*.test.js
npm --prefix frontend run build
```
Expected: `25/25 pass`, `Compiled successfully`.

## 6B. Virtual Account, 6-Digit OTP & Statement Report ($0 Local SQLite)
1. Top-right **`Virtual Account`** button (ya `Portfolio -> + Create Virtual Account`) pe click karein.
2. Username, Email, Password, aur Starting Virtual Balance (`$1,000` se `$100,000+`) select karein.
3. **6-Digit Security OTP** modal me foran show hoga (aur backend console me bhi) — `Auto-Fill Code` click kar ke verify karein aur apni **Master Recovery Key (`ECLV-XXXX-XXXX-XXXX`)** save kar lein.
4. Aapka सारा data (`backend/data/eclipvion.db`) local SQLite me permanent save rehta hai, aur `Portfolio -> PDF / Print Statement` ya `Statement CSV` se kisi bhi waqt report download kar sakte hain.

## 7. Health Check (backend chal raha hai ya nahi)
```powershell
curl http://127.0.0.1:5000/api/v1/health
```
`"ok": true` aana chahiye.

## 8. Optional Settings — `backend/.env` (copy from `backend/.env.example`)
| Variable | Default | Matlab |
| :--- | :--- | :--- |
| `PORT` | 5000 | backend port |
| `HOST` | `0.0.0.0` | Localhost + Wi-Fi/LAN Network IP (`http://192.168.x.x:5000`) dono pe sunta hai |
| `API_TOKEN` | (empty) | set karein to portfolio/alerts/sync/WS protected |
| `CORS_ORIGIN` | * (dev) | allowed frontend URL |
| `RATE_LIMIT_MAX_PER_MIN` | 600 | per-IP limit |
| `WS_MAX_CLIENTS` | 100 | WebSocket cap |

Frontend (`frontend/.env.development`): `HOST=0.0.0.0` set hai — `npm start` chalate hi console me **On Your Network: `http://192.168.x.x:3000`** show hoga, aur Wi-Fi ke kisi bhi mobile/laptop se open karne par backend `http://192.168.x.x:5000` khud connect ho jayega. *(Agar mobile pe open na ho to Windows Defender Firewall me Node.js Private Network allow kar dein.)*

## 9. Common Problems
| Masla | Hal |
| :--- | :--- |
| `node:sqlite` error | Node 24+ install karein |
| Port 5000/3000 busy | `PORT=5001` set karein ya purani process band karein |
| Status `DIRECT` dikhta hai | Backend band hai — Terminal 1 chalayein |
| Binance blocked (region) | App khud Vision/Bybit/OKX pe switch karta hai |
| Push alerts nahi aate | Backend chalu hona chahiye + Alerts may "Enable Web Push" |
| Blank page after build | `npm install` dobara, phir `npm start` |

## 10. Quick Tips
- `Ctrl+K` = Command Palette
- Bell icon = Alerts manager
- Portfolio tab = Paper wallet ($10,000), journal, equity curve
