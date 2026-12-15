# NeuroAlign

Guided arm-rehabilitation companion for home exercise after stroke or frozen shoulder, combining real-time on-device pose estimation with a FastAPI + Redis + Supabase PostgreSQL (`pgvector` & full-text search) backend.

## Architecture

- **Frontend (`src/`)**: Next.js 16 (App Router + Turbopack), React 19, TypeScript, Tailwind CSS v4, client-side `@mediapipe/tasks-vision` pose tracking (`/wasm`, `/models/pose_landmarker_lite.task`), and Web Audio/Speech feedback. Video never leaves the user's device.
- **Core API (`backend/app/`)**: Python 3.13 + FastAPI, Pydantic v2, SQLAlchemy 2.0 async, PyJWT Supabase Auth verification, sliding-window rate limiting, WebSocket telemetry + SSE job stream broker, Random Forest rep classifier (`src/ml/model.json`), adaptive plan progression engine, and server-side PDF report generation (`fpdf2`).
- **Async Worker (`backend/app/worker.py`)**: Redis Streams (`neuroalign:jobs:reports`) background job processor for PDF report generation with in-process fallback during single-process local development.
- **Database & Search (`supabase/migrations/`)**: Supabase PostgreSQL storing `patient_profiles`, `session_summaries` (`jsonb` reps + `tsvector`/GIN full-text search + `pgvector` HNSW cosine similarity embeddings), `session_checkins`, `report_jobs`, and `app_health`.
- **Edge & Containers (`infra/proxy/`, `Dockerfile`, `backend/Dockerfile`, `docker-compose.yml`)**: Caddy / Nginx reverse proxy with immutable CDN headers for `/wasm/*`, `/models/*`, and `/_next/static/*`.

## Local Development

### 1. Environment Configuration

Copy the environment templates and fill in your Supabase project credentials:

- Frontend: `.env.example` -> `.env.local`
- Backend: `backend/.env.example` -> `backend/.env`

### 2. Run Backend API & Worker

```powershell
cd backend
.\.venv\Scripts\python.exe -m uvicorn app.main:app --reload --port 8000
```

Optional dedicated worker process (when Redis is running):

```powershell
cd backend
.\.venv\Scripts\python.exe -m app.worker
```

### 3. Run Next.js Frontend

```powershell
npm install
npm run dev
```

Open `http://localhost:3000`. Requests to `/api/v1/*` proxy to `BACKEND_INTERNAL_URL` (default `http://127.0.0.1:8000`). If the FastAPI service is offline, client storage (`src/storage/`), rep scoring (`src/ml/classifier.ts`), and PDF generation (`src/report/pdf.ts`) fall back cleanly in-browser.

### 4. Containerized Stack (Docker Desktop)

```powershell
docker compose --env-file .env.local up --build
```

Services: Caddy proxy (`:80`), Next.js (`:3000`), FastAPI (`:8000`), Redis (`7.4-alpine`), and Python Worker.

## Verification

- **Frontend tests, typecheck, and production build**:
  - `npm test`
  - `npm run typecheck`
  - `npm run build`
- **Backend lint and test suite**:
  - `cd backend` -> `ruff check app tests` & `pytest --cov=app --cov-report=term-missing`

## Guides

- [Supabase Setup](file:///d:/NeuroAlign/SUPABASE_SETUP.md)
- [Vercel Deployment](file:///d:/NeuroAlign/VERCEL_DEPLOYMENT.md)
