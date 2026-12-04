# DEPLOYMENT_GUIDE — Eclipvion Complete Frontend & Backend Deployment Guide ($0 Free)

> Yeh complete step-by-step guide hai ke **Backend (`Node.js 24 + SQLite DB + WebSocket + Gmail OTP`)** aur **Frontend (`React` on GitHub Pages / Vercel)** ko **100% Free ($0)** kaisay deploy aur aapas mein connect karna hai.

---

## Step 0 — Deployment Ka Sahi Sequence (4 Steps Overview)

Deployment hamesha is tarteeb (order) mein karein taakay pehli dafa mein hi sab connect ho jaye:

1. **Step 1:** Poora project **GitHub Repository** par push karein.
2. **Step 2:** Pehle **Backend** deploy karein (Render / Koyeb Docker **YA** Apna PC + Cloudflare Tunnel) aur uska **`https://...` URL** copy karein.
3. **Step 3:** Woh Backend HTTPS URL GitHub Actions Variable **`REACT_APP_BACKEND_URL`** mein daal kar **Frontend** ko **GitHub Pages** par deploy karein.
4. **Step 4:** Backend mein **`CORS_ORIGIN`** aur **Gmail `SMTP_USER` / `SMTP_PASS`** set kar ke live test karein!

---

## Step 1 — Project Ko GitHub Par Push Karein

PowerShell mein project root folder (`crypto-trading-app`) khol kar yeh commands ek-ek kar ke chalayein:

```powershell
git status
git branch -M main
git remote add origin https://github.com/<YOUR_GITHUB_USERNAME>/<YOUR_REPO_NAME>.git
git push -u origin main
```
*(Agar `origin` pehle se added hai to sirf `git push origin main` chalayein. `backend/.env` aur `backend/data/*.db` `.gitignore` mein hain isliye aapka password/data safe rahega.)*

---

## Step 2 — Backend Deploy Karein (3 Zero-Cost `$0` Options)

> **Kyun Zaroori Hai:** GitHub Pages sirf static Frontend (`HTML/CSS/JS`) chala sakta hai — Node.js server, `/ws` WebSocket, aur SQLite database (`eclipvion.db`) ke liye Backend server chahiye jiska link **`https://`** ho.

### Option 2A — 24/7 Cloud Hosting (Render.com ya Koyeb — Recommended Free Docker)
`backend/Dockerfile` (`node:24-alpine` + Multi-Worker Cluster) pehle se ready hai!

1. [Render.com](https://render.com) (ya [Koyeb.com](https://www.koyeb.com)) par free Sign Up karein -> **`New +`** -> **`Web Service`** click karein.
2. Apna GitHub account connect kar ke apni repository select karein.
3. Yeh settings fill karein:
   - **Name:** `eclipvion-backend`
   - **Root Directory:** `backend`
   - **Language / Runtime:** **`Docker`** *(Important: Docker select karne se Node 24 + `node:sqlite` automatic mil jata hai!)*
   - **Instance Type:** **`Free ($0/month)`**
4. **Environment Variables** section mein **`Add Environment Variable`** click kar ke yeh daalein:

| Key | Value | Maqsad |
| :--- | :--- | :--- |
| `NODE_ENV` | `production` | Production performance mode |
| `HOST` | `0.0.0.0` | Public cloud binding |
| `PORT` | `5000` | HTTP API + `/ws` WebSocket port |
| `CORS_ORIGIN` | `https://<YOUR_GITHUB_USERNAME>.github.io` | Aapke Frontend domain ko allow karne ke liye *(Note: end mein `/` ya `/repo-name` **NAHI** lagana!)* |
| `CLUSTER_WORKERS` | `2` | API Gateway + Load Balancing workers |
| `SQLITE_DB_PATH` | `/usr/src/app/data/eclipvion.db` | Database file path |
| `SMTP_HOST` | `smtp.gmail.com` | Real Email OTP ke liye |
| `SMTP_PORT` | `465` | Gmail SSL Port *(agar cloud port 465 block kare to `587` rakhein)* |
| `SMTP_USER` | `aapka_email@gmail.com` | Sender Gmail address |
| `SMTP_PASS` | `xxxx xxxx xxxx xxxx` | Google 16-char **App Password** (`https://myaccount.google.com/apppasswords`) |

5. **`Create Web Service` / `Deploy`** par click karein. 2–3 minute mein aapko live HTTPS URL mil jayega:
   - Example: **`https://eclipvion-backend.onrender.com`**
6. Browser mein khol kar check karein:
   - `https://eclipvion-backend.onrender.com/api/v1/health` -> `"ok": true` aana chahiye!

> **Note on Free Cloud Disk:** Free Render/Koyeb container restart hone par container ke andar wali temporary disk reset ho sakti hai. Agar aap chahte hain ke database (`backend/data/eclipvion.db`) 100% permanent aapki apni hard drive par rahe, to niche wala **Option 2B** ya **Option 2C** use karein!

---

### Option 2B — Permanent Local DB Apne PC Par + Free Cloudflare HTTPS Tunnel ($0)
Is tarike mein Backend + SQLite DB aapke apne PC par chalta hai aur Cloudflare aapko free **`https://`** link deta hai jo GitHub Pages ke saath seedha connect ho jata hai:

1. **Terminal 1 — Backend Start Karein:**
   ```powershell
   cd backend
   npm run start:cluster
   ```
2. **Terminal 2 — Cloudflare Tunnel Install & Start Karein (Free, No Account Needed):**
   ```powershell
   winget install --id Cloudflare.cloudflared
   cloudflared tunnel --url http://localhost:5000
   ```
3. Terminal mein aapko `https://random-name-1234.trycloudflare.com` jaisa HTTPS URL milega — yehi aapka Backend URL hai!

---

### Option 2C — Full VPS Deployment (Oracle Cloud Free VM / DigitalOcean / Ubuntu VPS)
Agar aapke paas koi bhi Linux VPS hai to Frontend + Backend dono ek hi command se permanent disk ke saath chal jayenge:

```bash
git clone https://github.com/<YOUR_GITHUB_USERNAME>/<YOUR_REPO_NAME>.git
cd <YOUR_REPO_NAME>
cp backend/.env.example backend/.env
nano backend/.env   # SMTP_USER aur SMTP_PASS daal kar save karein
docker compose up -d --build
```

---

## Step 3 — Frontend Ko GitHub Pages Par Deploy Karein (Build GitHub Par Run Hoga)

Project mein [deploy-frontend.yml](./.github/workflows/deploy-frontend.yml) pehle se maujood hai. Aapko apne PC par build chalane ki zaroorat nahi — GitHub khud Node 24 par build bana kar publish karega!

### 3.1 — GitHub Pages Enable Karein (Sirf 1 Dafa)
1. GitHub par apni repository kholein -> **`Settings`** tab par click karein.
2. Left sidebar mein **`Pages`** par click karein.
3. **Build and deployment -> Source** dropdown mein **`GitHub Actions`** select karein.

### 3.2 — Backend URL Ko GitHub Variable Mein Save Karein
1. GitHub repository mein **`Settings`** -> **`Secrets and variables`** -> **`Actions`** par jayein.
2. **`Variables`** tab kholein -> **`New repository variable`** click karein:
   - **Name:** `REACT_APP_BACKEND_URL`
   - **Value:** Step 2 wala Backend HTTPS URL (maslan `https://eclipvion-backend.onrender.com` — aakhir mein `/` na lagayein).
3. **`Add variable`** click karein. *(WebSocket `wss://.../ws` Frontend khud automatic bana leta hai!)*

### 3.3 — Build Run Karwayein & Live Link Hasil Karein
1. GitHub repository ke upar **`Actions`** tab par click karein.
2. Left side se **`Deploy Eclipvion Frontend to GitHub Pages`** workflow select karein.
3. Right side par **`Run workflow`** -> green **`Run workflow`** button dabayein.
4. 1–2 minute mein build green ho jayega aur aapki live website tayyar hogi:
   - **`https://<YOUR_GITHUB_USERNAME>.github.io/<YOUR_REPO_NAME>/`**

*(Bonus Alternative — Vercel Free Hosting: Agar aap GitHub Pages ki jagah [Vercel.com](https://vercel.com) par deploy karna chahein to repo import karein -> **Root Directory:** `frontend` rakhein -> Environment Variable `REACT_APP_BACKEND_URL=https://...` dein -> **Deploy** click karein!)*

---

## Step 4 — Live Connection & Email OTP Test Karein

1. Apna live Frontend link kholein (`https://<YOUR_GITHUB_USERNAME>.github.io/<YOUR_REPO_NAME>/`).
2. Top-right bar mein green dot ke saath **`LIVE • BACKEND`** likha nazar aana chahiye.
3. **`Sign Up / Trade`** button par click karein -> Apna email daal kar **Create Account** karein:
   - Agar `SMTP_USER` aur `SMTP_PASS` set hain to **6-digit OTP email** seedha Gmail inbox mein aayega!
   - OTP verify karte hi aapka Paper Wallet fund ho jayega aur saari trades + TP/SL 24/7 Backend DB mein chalengi.

---

## Troubleshooting (Agar Koi Error Aaye To Fori Hal)

| Masla (Symptom) | Wajah (Cause) | 1-Minute Fix |
| :--- | :--- | :--- |
| Top bar mein `LIVE • BINANCE` aa raha hai (`BACKEND` nahi) | `REACT_APP_BACKEND_URL` set nahi hua ya build dobara run nahi kiya | GitHub `Settings -> Secrets and variables -> Actions -> Variables` mein `REACT_APP_BACKEND_URL` check karein aur `Actions -> Run workflow` dobara chalayein *(Ya fori test ke liye URL ke aage `?backend=https://your-backend-url` lagayein)* |
| Sign Up / Login par `Failed to fetch` ya `CORS error` | Backend ke `CORS_ORIGIN` mein `/repo-name` ya `/` laga diya hai | Backend `CORS_ORIGIN` mein **sirf** `https://<YOUR_GITHUB_USERNAME>.github.io` likhein (ya `*` kar dein) |
| Browser Console mein `Mixed Content blocked` | Frontend `https://` par hai aur Backend `http://` par | Backend hamesha `https://` wala dein (Render/Koyeb URL ya `cloudflared tunnel --url http://localhost:5000`) |
| Cloud par Gmail OTP nahi ja raha (`SMTP connection timed out`) | Kuch cloud hosts Port `465` block karte hain | Backend env mein `SMTP_PORT=587` kar dein (hamara `otpService.js` Port `465` SSL aur `587` STARTTLS dono support karta hai!) |
