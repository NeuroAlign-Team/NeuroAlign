# NeuroAlign

NeuroAlign is a camera-based web app for guided arm-raise practice. It tracks posture and arm movement on-device, provides live visual and audio feedback, and saves numeric practice summaries. It is a training aid, not a medical device; it is not clinically validated and does not diagnose, prescribe, or replace clinician guidance.

## Features

- Guided setup, camera placement, and a personal starting-range assessment.
- Seated and standing front arm raises and side lateral raises.
- In-browser pose tracking with MediaPipe Pose Landmarker (`@mediapipe/tasks-vision`), posture feedback, and accepted/blocked repetition counts.
- Supplementary Random Forest rep quality classification (`src/ml/model.json`) served by FastAPI with automatic in-browser fallback when offline.
- English and Tamil interface text and browser speech cues *(Tamil voice availability varies by browser and device; test on your target device)*.
- Account-specific profile, baseline, session history search (Postgres GIN FTS + kinematic vector similarity), and post-session check-ins saved in Supabase PostgreSQL.
- Draft adaptive practice progression rules and downloadable session/progress PDF reports (`fpdf2` server-side + `jsPDF` client fallback).

Camera video is processed on the device and is never uploaded or stored by the app. Camera access requires `localhost` during development or HTTPS when deployed. Follow the on-screen safety guidance and stop if movement causes pain or concerning symptoms.

## Technology

| Layer | Technology | Purpose |
| --- | --- | --- |
| Frontend | Next.js 16 (App Router + Turbopack), React 19, TypeScript, Tailwind CSS v4 | SSR-safe UI, `/api/health` readiness route, `/api/v1/*` proxy rewrites |
| Pose & Speech | MediaPipe Tasks Vision, Web Audio & Speech APIs | On-device pose landmarks and bilingual voice cues |
| Backend API | Python 3.13, FastAPI, Pydantic v2, SQLAlchemy 2.0 Async, PyJWT, fpdf2 | Auth, rate limiting, adaptive plans, ML scoring, WebSockets/SSE, PDF reports |
| Async Worker | Python Worker (`app.worker`) + Redis Streams | Background PDF report job processing (`report_jobs`) |
| Database & Search | Supabase PostgreSQL (`jsonb`, Auth, RLS), `pgvector` HNSW, Postgres GIN FTS | Persistent profiles, sessions, check-ins, and filtered/kinematic search |
| Cache | Redis (`redis.asyncio`) with in-memory fallback | Response caching, sliding-window rate limits, job queue |
| Proxy & Containers | Caddy / Nginx, multi-stage Dockerfiles, Docker Compose | Single-origin routing, WebSocket/SSE proxying, immutable `/wasm` & `/models` cache headers |
| Testing & CI | Vitest, Pytest (`pytest-cov`), Ruff, TypeScript (`tsc`) | Automated frontend, API, service, and build verification |

## Run Locally

### 1. Environment Configuration

Copy the environment templates and fill in your Supabase credentials:

- **Frontend** (`.env.example` → `.env.local`):
  ```dotenv
  NEXT_PUBLIC_SUPABASE_URL=https://YOUR_PROJECT.supabase.co
  NEXT_PUBLIC_SUPABASE_ANON_KEY=YOUR_SUPABASE_PUBLIC_ANON_KEY
  NEXT_PUBLIC_API_BASE_URL=
  BACKEND_INTERNAL_URL=http://127.0.0.1:8000
  ```
- **Backend** (`backend/.env.example` → `backend/.env`):
  Set `SUPABASE_URL`, `SUPABASE_ANON_KEY`, and `DATABASE_URL` *(Supabase Connect → Session pooler URI; leave `DATABASE_URL=` blank only for offline local SQLite fallback)*.

Never put a Supabase `service_role` key in browser code or commit `.env` files. Apply the SQL migrations in `supabase/migrations/` in filename order, and add `http://localhost:3000` (and `http://localhost`) to Supabase Auth allowed redirect URLs.

### 2. Option A — Full Docker Stack (Recommended on Windows/Linux/macOS)

Runs Caddy (`:80`), Next.js (`:3000`), FastAPI (`:8000`), Redis, and the Python async worker:

```powershell
docker compose --env-file .env.local up --build -d
```

Open `http://localhost`.

### 3. Option B — Separate Dev Servers (Next.js + FastAPI)

- **Backend** (`backend/`): `.\.venv\Scripts\python.exe -m uvicorn app.main:app --reload --port 8000`
- **Frontend** (repo root): `npm ci` then `npm run dev` (`http://localhost:3000`)

If the FastAPI backend is offline locally, storage (`src/storage/`), ML scoring (`src/ml/classifier.ts`), and PDF exports (`src/report/pdf.ts`) fall back cleanly in-browser.

## Checks

```bash
# Frontend
npm test
npm run typecheck
npm run build

# Backend (from backend/)
ruff check app tests
pytest --cov=app --cov-report=term-missing
```

## Production Deployment (Vercel + Render + Supabase)

1. **Database (Supabase)**: Ensure all files in `supabase/migrations/` have been applied.
2. **Backend API (Render via `render.yaml`)**:
   - Create a Blueprint or Docker Web Service pointing to `backend/Dockerfile` (`healthCheckPath: /api/v1/health`).
   - Add `DATABASE_URL` (Supabase Session pooler URI), `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_JWT_SECRET` (if using `HS256` tokens), `REDIS_URL` (e.g. Upstash Redis or Render Redis; optional with in-memory fallback), and `ALLOWED_ORIGINS` (e.g. `["https://your-app.vercel.app"]`).
   - *(Note: Using Vercel for Next.js prevents users from seeing Render's free-tier cold-start loading screen on page load. Upgrading Render to Starter or pinging `/api/v1/health` keeps the API warm.)*
3. **Frontend (Vercel via `vercel.json`)**:
   - Import the repository with Next.js detected automatically (`vercel.json`).
   - Set `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, and `BACKEND_INTERNAL_URL` (your deployed Render HTTPS URL).
   - Add your Vercel HTTPS domain to Supabase Auth **Site URL** and **Redirect URLs**, then verify sign-in, camera permission, training session, History search, and PDF reports.

## Project Structure

```text
src/app/              Next.js App Router pages, layout, and /api/health probe
src/core/             Pose processing, calibration, posture features, rep rules
src/lib/              Supabase client and typed FastAPI client (apiClient.ts)
src/ml/               Random Forest classifier and exported model
src/report/           Client fallback PDF reports
src/storage/          FastAPI-first storage wrappers with Supabase fallback
src/styles/           Shared responsive Tailwind CSS styles
src/ui/               Screens, modular components, session hook, audio & i18n
backend/app/          FastAPI routers, services, async worker, SQLAlchemy models
infra/proxy/          Caddy and Nginx reverse proxy configs
public/models/        MediaPipe Pose Landmarker model
public/wasm/          MediaPipe runtime files
supabase/migrations/  PostgreSQL schema, RLS, pgvector & FTS migrations
tests/                Frontend Vitest suites
```

## Safety and Privacy

NeuroAlign is intended for practice and demonstration, not clinical decision-making. Its posture measurements, model labels, and draft plan rules have not been established as clinically valid. Review exercise plans with a qualified clinician. Do not commit passwords, API secrets, personal health information, or identifiable camera footage to this repository.
