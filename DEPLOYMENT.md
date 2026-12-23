# AgriLabel AI — Deployment Guide

## Architecture

| Component | Host | Notes |
|-----------|------|-------|
| React frontend (Vite SPA) | **Vercel** | Static build, SPA rewrites |
| Express API server | **Render (free)** | `server.ts`, listens on `process.env.PORT` |
| Database | **MongoDB Atlas** | Free-tier M0 cluster |
| Photo storage | **MongoDB GridFS** | `photos` bucket — no disk writes |

---

## Environment Variables

### Render (server)

| Variable | Required | Description |
|----------|----------|-------------|
| `MONGODB_URI` | ✅ | Atlas connection string |
| `JWT_SECRET` | ✅ | Random string for JWT signing |
| `JWT_EXPIRES` | | Token lifetime (default `24h`) |
| `CLIENT_ORIGIN` | | Vercel URL for CORS (e.g. `https://agrilabel.vercel.app`) |
| `ADMIN_USERNAME` | ✅ (one-time) | Username for `npm run create-admin` |
| `ADMIN_PASSWORD` | ✅ (one-time) | Password (min 8 chars) |
| `AI_PROVIDER` | | `gemini` / `openai` / `none` |
| `GEMINI_API_KEY` | | Free-tier Gemini key |
| `GEMINI_MODEL` | | Default: `gemini-3.1-flash-lite` |
| `OPENAI_API_KEY` | | OpenAI key |
| `OPENAI_MODEL` | | Default: `gpt-6.1-terra` |
| `PORT` | auto | Render sets this automatically |

### Vercel (frontend)

| Variable | Required | Description |
|----------|----------|-------------|
| `VITE_API_MODE` | | Set `http` to hide demo buttons and use live API |
| `VITE_API_URL` | | Render API URL (used for dev proxy only) |

---

## Render Setup

### Build Command
```
npm install && npm run build
```

### Start Command
```
npm start
```

### Step-by-step

1. Push this repo to GitHub.
2. On Render, create a **Web Service** → connect your GitHub repo.
3. Set **Root Directory** to `/` (the repo root).
4. Set **Build Command** to: `npm install && npm run build`
5. Set **Start Command** to: `npm start`
6. Add all required environment variables from the table above.
7. Deploy. Note the URL (e.g. `https://agrilabel-api.onrender.com`).
8. **Create the admin** — in the Render shell, run:
   ```
   npm run create-admin
   ```
   Or run it locally with your `.env` pointing at Atlas:
   ```
   ADMIN_USERNAME=admin ADMIN_PASSWORD=secure-password MONGODB_URI="..." JWT_SECRET="..." npm run create-admin
   ```

---

## Vercel Setup

1. Import the repo in Vercel.
2. Framework preset: **Vite**.
3. Build command: `npm run build`
4. Output directory: `dist`
5. Add environment variables (`VITE_API_MODE=http`).
6. After deploy, copy the Vercel URL and set it as `CLIENT_ORIGIN` in Render.

---

## API Endpoints

### Public (no auth)
| Method | Route | Purpose |
|--------|-------|---------|
| GET | `/api/health` | Health check |
| POST | `/api/auth/login` | Admin login → returns JWT |
| GET | `/api/profiles` | List local profiles |
| POST | `/api/profiles` | Create profile |
| POST | `/api/profiles/login` | Profile PIN login |

### Protected (Bearer token required)
| Method | Route | Purpose |
|--------|-------|---------|
| PATCH | `/api/profiles/:id/pin` | Change PIN |
| PATCH | `/api/profiles/:id/language` | Change language |
| DELETE | `/api/profiles/:id` | Delete profile |
| POST | `/api/ai/test` | Test AI connectivity |
| GET | `/api/diagnostics` | OCR diagnostics |
| POST | `/api/diagnostics/refresh` | Refresh diagnostics |
| POST | `/api/preview` | Preview image quality |
| POST | `/api/demo` | Generate synthetic demo scan |
| POST | `/api/scan` | Full label scan with OCR |
| POST | `/api/qa` | Ask a question about a scan |
| GET | `/api/history` | Search scan history |
| POST | `/api/history` | Save a scan to history |
| GET | `/api/history/:scanId` | Load full scan report |
| DELETE | `/api/history/:scanId/qa` | Clear Q&A for a scan |
| DELETE | `/api/history/:scanId` | Delete a scan |
| DELETE | `/api/history` | Clear all history |
| GET | `/api/photos/:fileId` | Download a photo from GridFS |
| GET | `/api/scans/:scanId/photos` | List photos for a scan |
| POST | `/api/sync/push` | Push offline scans to server |
| GET | `/api/sync/pull` | Pull scans since a date |

---

## Offline Sync Flow

1. Client stores scans locally (IndexedDB / localStorage).
2. When online, client calls `POST /api/sync/push` with:
   ```json
   {
     "profile_id": "uuid",
     "scans": [{ "scan": { ... }, "thumbnails": { ... } }]
   }
   ```
3. Server returns `{ inserted: N, updated: M }`.
4. To get new scans: `GET /api/sync/pull?profile_id=uuid&since=ISO_DATE`.

---

## Local Development

```bash
# 1. Copy .env.example → .env, fill in values
# 2. Install deps
npm install

# 3. Create admin (requires MongoDB running locally or Atlas URI)
npm run create-admin

# 4. Start dev server (Express + Vite)
npm run dev
```

The dev server runs Express on port 3000 with Vite middleware for HMR.

For frontend-only development:
```bash
VITE_API_MODE=http npx vite
```
