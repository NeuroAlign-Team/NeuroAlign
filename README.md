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
| Frontend | Next.js 16 (Static Export + Turbopack Dev), React 19, TypeScript, Tailwind CSS v4 | Global static CDN frontend (`./out`) with local dev `/api/v1/*` proxy |
| Pose & Speech | MediaPipe Tasks Vision, Web Audio & Speech APIs | On-device pose landmarks and bilingual voice cues |
| Backend API | Python 3.13, FastAPI, Pydantic v2, SQLAlchemy 2.0 Async, PyJWT, fpdf2 | Auth, rate limiting, adaptive plans, ML scoring, WebSockets/SSE, PDF reports |
| Async Worker | Python Worker (`app.worker`) + Redis Streams | Background PDF report job processing (`report_jobs`) |
| Database & Search | Supabase PostgreSQL (`jsonb`, Auth, RLS), `pgvector` HNSW, Postgres GIN FTS | Persistent profiles, sessions, check-ins, and filtered/kinematic search |
| Cache | Redis (`redis.asyncio`) with in-memory fallback | Response caching, sliding-window rate limits, job queue |
| Edge & Containers | Render Static Rewrites, Caddy, Docker, Docker Compose | Single-URL routing (`/` → static site, `/api/v1/*` → FastAPI), immutable `/wasm` & `/models` headers |
| Testing & CI | Vitest, Pytest (`pytest-cov`), Ruff, TypeScript (`tsc`) | Automated frontend, API, service, and build verification |

## Run Locally

### 1. Quick Start (Frontend Only)

Cloned copies connect out of the box using NeuroAlign's public RLS-protected Supabase configuration — no `.env.local` setup is required to run locally:

```bash
npm ci
npm run dev
```

Open `http://localhost:3000`. Without FastAPI running locally, storage, adaptive scoring, and PDF exports automatically fall back to direct Supabase RLS and in-browser engines.

### 2. Optional Custom Environment Overrides

To point a clone at your own Supabase project instead, copy `.env.example` → `.env.local` and `backend/.env.example` → `backend/.env` and update:

- **Frontend** (`.env.local`): `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`
- **Backend** (`backend/.env`): `SUPABASE_URL`, optional `DATABASE_URL` *(Supabase Connect → Session pooler URI; leave blank for local SQLite fallback)*

Never put a Supabase `service_role` key or database password in browser code or commit `.env` files. Apply `supabase/migrations/` in filename order on custom Supabase projects, and include `http://localhost:3000/**` in Supabase Auth allowed redirect URLs for password-reset/email-confirmation redirects.

### 3. Option A — Full Docker Stack

Runs Caddy (`:80`), static frontend (`:3000`), FastAPI (`:8000`), Redis, and the Python async worker:

```powershell
docker compose up --build -d
```

Open `http://localhost`.

### 4. Option B — Separate Dev Servers (Next.js + FastAPI)

- **Backend** (`backend/`): `.\.venv\Scripts\python.exe -m uvicorn app.main:app --reload --port 8000`
- **Frontend** (repo root): `npm ci` then `npm run dev` (`http://localhost:3000`)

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

## Deploy to Render (Single URL `neuroalign.onrender.com`, No Loading Page)

1. Apply all SQL files in `supabase/migrations/` to your Supabase project.
2. In **dashboard.render.com**, click **New +** → **Blueprint** and connect this GitHub repo (`main` branch).
3. Render reads [render.yaml](file:///d:/NeuroAlign/render.yaml) and provisions both services:
   - **`neuroalign` (Render Static Site, `$0`)**: Always-on CDN frontend (`https://neuroalign.onrender.com`, zero spinning-up screen) with built-in `/api/v1/*` rewrite rules proxying behind the scenes to `neuroalign-api`.
   - **`neuroalign-api` (Render Web Service, Docker, Free or Starter)**: FastAPI backend (`backend/Dockerfile`).
4. Fill the prompted environment variables:
   - On `neuroalign-api`: `DATABASE_URL` (Supabase Session pooler URI), `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_JWT_SECRET` *(if using `HS256`)*, and optional `REDIS_URL`.
   - On `neuroalign`: `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY`.
5. If Render assigns a suffix to `neuroalign-api` (for example `neuroalign-api-xxxx.onrender.com`), update the `/api/v1/*` rewrite destination on `neuroalign` under **Redirects/Rewrites** and update `ALLOWED_ORIGINS` on `neuroalign-api` to match your static URL.
6. In **Supabase → Authentication → URL Configuration**, set **Site URL** to `https://neuroalign.onrender.com` and add `https://neuroalign.onrender.com/**` to **Redirect URLs**.

## Project Structure

```text
src/app/              Next.js App Router root layout and entry page
src/core/             Pose processing, calibration, posture features, rep rules
src/lib/              Supabase client and typed FastAPI client (apiClient.ts)
src/ml/               Random Forest classifier and exported model
src/report/           Client fallback PDF reports
src/storage/          FastAPI-first storage wrappers with Supabase fallback
src/styles/           Shared responsive Tailwind CSS styles
src/ui/               Screens, modular components, session hook, audio & i18n
backend/app/          FastAPI entry, schemas, database, routes, services, worker
infra/proxy/          Caddyfile reverse proxy for local Docker
public/models/        MediaPipe Pose Landmarker model
public/wasm/          MediaPipe runtime files
supabase/migrations/  PostgreSQL schema, RLS, pgvector & FTS migrations
tests/                Frontend Vitest suites
```

## Safety and Privacy

NeuroAlign is intended for practice and demonstration, not clinical decision-making. Its posture measurements, model labels, and draft plan rules have not been established as clinically valid. Review exercise plans with a qualified clinician. Do not commit passwords, API secrets, personal health information, or identifiable camera footage to this repository.
