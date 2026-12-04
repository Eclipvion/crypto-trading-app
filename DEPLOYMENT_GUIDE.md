# DEPLOYMENT_GUIDE — Eclipvion Frontend (GitHub Pages) & Backend Connection Guide

> Yeh guide batati hai ke **Frontend ko GitHub par hi build chala kar (GitHub Actions -> GitHub Pages)** kaisay free deploy karna hai, aur **Backend (`Node.js 24 + SQLite + WebSocket`) ko Frontend ke saath kaisay connect karna hai**.

---

## 1. Architecture Samjhein (Frontend + Backend Kaisay Baat Karte Hain)

Eclipvion me 2 parts hain:

1. **Frontend (`frontend/` — Static React App):**
   - Yeh **GitHub Pages** (`https://<your-username>.github.io/<repo-name>/`) par **100% Free** deploy hota hai.
   - Build aapke PC par chalane ki zaroorat nahi — `.github/workflows/deploy-frontend.yml` file add kar di gayi hai jo **GitHub ke apne server par Node 24 install kar ke `npm run build` chalati hai** aur live publish kar deti hai!

2. **Backend (`backend/` — Node.js 24 + SQLite `eclipvion.db` + `/ws` WebSocket):**
   - GitHub Pages sirf static HTML/JS/CSS host karta hai (Node.js server ya SQLite DB GitHub Pages ke andar nahi chalta).
   - Isliye Backend ko aap **Apne PC + Free Cloudflare HTTPS Tunnel** par, ya kisi **Free Cloud Container (Render / Koyeb / Oracle Free VPS)** par chalate hain, aur uska **HTTPS URL** (`REACT_APP_BACKEND_URL`) Frontend ko de dete hain!

> **Zaroori Browser Rule (HTTPS Mixed Content):**
> GitHub Pages hamesha **`https://`** par chalta hai. Browser security ki wajah se `https://` website sirf **`https://`** (REST API) aur **`wss://`** (WebSocket) backend se connect ho sakti hai (`http://192.168.x.x:5000` ko `https://github.io` block kar deta hai). Niche diye gaye teeno backend tarike automatic **`https://` + `wss://`** dete hain!

---

## 2. Frontend Ko GitHub Pages Par Deploy Karna (Build GitHub Par Hi Run Hoga)

Project me `.github/workflows/deploy-frontend.yml` pehle se tayyar hai. Aapko sirf yeh 4 steps karne hain:

### Step 2.1 — Code GitHub Repository Par Push Karein
PowerShell me (har command alag line par):
```powershell
git remote add origin https://github.com/<YOUR_USERNAME>/<YOUR_REPO>.git
git branch -M main
git push -u origin main
```
*(Agar remote pehle se added hai to sirf `git push origin main` chalayein.)*

### Step 2.2 — GitHub Pages Source Ko "GitHub Actions" Karein (Sirf Ek Baar)
1. Apni GitHub repository kholein -> **`Settings`** tab par click karein.
2. Left menu me **`Pages`** par click karein.
3. **Build and deployment -> Source** dropdown me **`Deploy from a branch`** ki jagah **`GitHub Actions`** select karein.

### Step 2.3 — Backend URL Variable Set Karein (GitHub Par)
1. GitHub repository me **`Settings`** -> **`Secrets and variables`** -> **`Actions`** kholein.
2. **`Variables`** tab select karein -> **`New repository variable`** par click karein:
   - **Name:** `REACT_APP_BACKEND_URL`
   - **Value:** Aapka Backend HTTPS URL (maslan `https://eclipvion-backend.onrender.com` ya `https://xyz.trycloudflare.com` — trailing `/` na lagayein).
   - *(Note: WebSocket URL alag se dene ki zaroorat nahi! Frontend khud `https://...` ko `wss://.../ws` bana leta hai.)*

### Step 2.4 — GitHub Par Build Run Karwayein!
Aap 2 tariko se GitHub par build run karwa sakte hain:
- **Automatic:** Jab bhi aap `main` branch par `git push` karenge, GitHub khud build run kar ke deploy kar dega.
- **Manual Button (Jab chahein GitHub UI se build chalayein):**
  1. GitHub repo me **`Actions`** tab par click karein.
  2. Left side se **`Deploy Eclipvion Frontend to GitHub Pages`** select karein.
  3. Right side par **`Run workflow`** button dabayein (yahan aap chaho to naya `backend_url` bhi seedha box me daal kar build chala sakte hain!).
  4. 1–2 minute me green tick aayega aur aapka live link ban jayega:
     **`https://<YOUR_USERNAME>.github.io/<YOUR_REPO>/`**

---

## 3. Backend Ko Frontend Se Kaisay Connect Karein (3 Zero-Cost `$0` Tarike)

### Tarika A — Sab Se Aasan & `$0` Free: Backend Apne PC Par + Free Cloudflare HTTPS Tunnel
Agar aap chahte hain ke SQLite database (`backend/data/eclipvion.db`) aapke apne PC/Laptop par hi rahe aur GitHub Pages (`https://<username>.github.io/...`) us se live connect ho:

1. **Terminal 1 — Backend Start Karein:**
   ```powershell
   cd backend
   npm run start:cluster
   ```
2. **Terminal 2 — Free Cloudflare Tunnel Chalayein (No Account / No Domain Needed):**
   Windows PowerShell me ek baar install karein:
   ```powershell
   winget install --id Cloudflare.cloudflared
   ```
   Phir tunnel start karein:
   ```powershell
   cloudflared tunnel --url http://localhost:5000
   ```
   Terminal me aapko ek free **`https://`** URL milega, maslan:
   `https://random-words-1234.trycloudflare.com`

3. **Frontend (GitHub Pages) Se Connect Karne Ke 2 Options:**
   - **Instant Bina Rebuild Kiye (1 Second Me!):**
     Apne GitHub Pages URL ke aage `?backend=` laga kar kholein:
     ```text
     https://<YOUR_USERNAME>.github.io/<YOUR_REPO>/?backend=https://random-words-1234.trycloudflare.com
     ```
     App foran aapke local PC ke SQLite Backend + `/ws` WebSocket se connect ho jayegi!
   - **Permanent Build Variable:**
     GitHub `Settings -> Secrets and variables -> Actions -> Variables` me `REACT_APP_BACKEND_URL` me yeh URL save kar ke `Actions -> Run workflow` daba dein.

---

### Tarika B — 24/7 Cloud Backend (Render.com / Koyeb / Railway — Dockerfile Ready)
`backend/Dockerfile` pehle se Node.js 24 + SQLite + Multi-Core Cluster ke saath ready hai!

1. [Render.com](https://render.com) ya [Koyeb](https://www.koyeb.com) par GitHub repo connect karein -> **New Web Service (Docker)**.
2. **Root Directory:** `backend`
3. **Environment Variables (`backend` service me ye set karein):**

| Variable | Value | Kyun Zaroori Hai |
| :--- | :--- | :--- |
| `NODE_ENV` | `production` | Production optimizations |
| `HOST` | `0.0.0.0` | Cloud load balancer ke liye |
| `PORT` | `5000` | Backend HTTP + `/ws` port |
| `CORS_ORIGIN` | `https://<YOUR_USERNAME>.github.io` | Sirf aapke GitHub Pages frontend ko API call allow karne ke liye *(testing me `*` bhi rakh sakte hain)* |
| `SQLITE_DB_PATH` | `/usr/src/app/data/eclipvion.db` | SQLite DB file path *(persistent disk attach karein agar restart ke baad bhi DB rakhna ho)* |
| `CLUSTER_WORKERS` | `2` | Multi-worker load balancing |

4. Deploy hone ke baad aapko `https://your-service-name.onrender.com` milega.
5. Woh URL GitHub Repo Variable **`REACT_APP_BACKEND_URL`** me daal kar GitHub Actions me **`Run workflow`** chala dein!

---

### Tarika C — Ek Hi VPS / Server Par Docker Compose (Frontend + Backend Together)
Agar aapke paas koi bhi Linux VPS (jaise Oracle Cloud Always-Free VM) hai:
```bash
git clone https://github.com/<YOUR_USERNAME>/<YOUR_REPO>.git
cd crypto-trading-app
docker compose up -d --build
```
Is mode me Nginx khud `/api` aur `/ws` ko `backend:5000` par forward karta hai (`same-origin`), aur `backend/data/eclipvion.db` disk volume par permanent save rehta hai.

---

## 4. Connection Kaise Check / Verify Karein?

1. **Backend Health Check (Browser ya PowerShell me kholein):**
   ```powershell
   curl https://<YOUR_BACKEND_URL>/api/v1/health
   ```
   Agar `"ok": true` aur `"upstreamState": "LIVE"` aaye to backend bilkul theek chal raha hai.

2. **Frontend Badge Check:**
   - Apna GitHub Pages link (`https://<YOUR_USERNAME>.github.io/<YOUR_REPO>/`) kholein.
   - Top-right status pill me **`LIVE • BACKEND`** (green dot) nazar aayega!
   - Ab **`Sign Up / Trade`** button dabayein -> Account banayein -> **6-Digit OTP** verify karein -> Aapka session start ho jayega aur saari trades Backend SQLite DB me 24/7 chalengi!

---

## 5. Common Deployment Issues & Unka Fori Hal

| Masla (Issue) | Wajah (Reason) | Fori Hal (Fix) |
| :--- | :--- | :--- |
| GitHub Pages par `LIVE • BINANCE` dikhta hai, `BACKEND` nahi | `REACT_APP_BACKEND_URL` khali hai ya backend band hai | GitHub Actions Variable `REACT_APP_BACKEND_URL` me `https://...` backend URL daalein (ya URL ke aage `?backend=https://...` lagayein) |
| Browser Console me `Mixed Content` error | GitHub Pages `https://` hai magar backend `http://` diya hai | Backend ke liye `https://` URL use karein (e.g. `cloudflared tunnel --url http://localhost:5000` ya Render HTTPS URL) |
| Browser Console me `CORS policy` error | Backend `CORS_ORIGIN` me purana localhost likha hai | Backend env me `CORS_ORIGIN=https://<YOUR_USERNAME>.github.io` (ya `*`) rakhein (`https://<user>.github.io` ke end me `/repo` ya `/` **na** lagayein — Origin sirf domain hota hai!) |
| GitHub Pages refresh (`F5`) par 404 | SPA routing | `.github/workflows/deploy-frontend.yml` me `cp build/index.html build/404.html` pehle se laga diya gaya hai, isliye 404 nahi aayega! |
