# NeuroAlign

NeuroAlign is a camera-based web app for guided arm-raise practice. It tracks posture and arm movement in the browser, provides live feedback, and saves numeric practice summaries. It is a training aid, not a medical device; it is not clinically validated and does not diagnose, prescribe, or replace clinician guidance.

## Features

- Guided setup, camera placement, and a personal starting-range assessment.
- Seated and standing front arm raises and side lateral raises.
- In-browser pose tracking with MediaPipe Pose Landmarker, posture feedback, and accepted/blocked repetition counts.
- A Random Forest model that provides a supplementary movement-quality label for a completed repetition. The model label is separate from rule-based repetition counting and exercise cues.
- English and Tamil interface text and browser speech cues. Tamil voice availability and pronunciation vary by browser and device; test on the device you plan to use.
- Account-specific profile, baseline, session history, and post-session check-ins saved with Supabase.
- A draft practice plan based on the person's profile, measured range, and recent matching session/check-in history. Its transparent rules provide practice guidance only; they are not clinical prescriptions.
- PDF progress reports.

Camera video is processed on the device and is not uploaded or stored by the app. Camera access requires `localhost` during development or HTTPS when deployed. Follow the on-screen safety guidance and stop if movement causes pain or concerning symptoms.

## Technology

| Technology | Purpose |
| --- | --- |
| React and TypeScript | Web interface and application logic |
| Vite | Local development server and production build |
| MediaPipe Tasks Vision | In-browser pose landmark detection |
| Random Forest | Supplementary movement-quality classification |
| Supabase Auth and Postgres | Sign-in and account-specific profile and session data |
| jsPDF | Downloadable progress reports |
| Vitest | Automated tests |

## Run locally

Requirements: Node.js and npm.

```bash
npm ci
```

Copy `.env.example` to `.env.local`, then fill in the Supabase project URL and public anon/publishable key:

```dotenv
VITE_SUPABASE_URL=https://YOUR_PROJECT.supabase.co
VITE_SUPABASE_ANON_KEY=YOUR_SUPABASE_PUBLIC_ANON_KEY
```

Never put a Supabase `service_role` key in the browser app or commit secrets. Local environment files are ignored by Git. Without the Supabase settings, sign-in and account-backed storage cannot connect.

Apply the SQL files in `supabase/migrations/` to your Supabase project in filename order. In Supabase Auth, enable the sign-in method used by the app and add the local URL (`http://localhost:5173`) to the allowed redirect URLs.

Start the development server:

```bash
npm run dev
```

Open the URL Vite prints (usually `http://localhost:5173`) and allow camera access. The required pose model and MediaPipe WASM runtime are included under `public/models/` and `public/wasm/`.

## Checks

```bash
npm test
npm run build
```

The build command type-checks the TypeScript app and creates the production files in `dist/`.

## Deploy to Vercel

1. Import this GitHub repository and select the `main` branch.
2. Use the Vite settings: build command `npm run build`, output directory `dist`.
3. Add `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` to Vercel Preview and Production environments.
4. Set the deployed HTTPS domain as the Supabase Auth site URL and add it to allowed redirect URLs. Keep the local URL allowed for development.
5. Deploy, then check sign-in, camera permission, a practice session, History, Report, and Tamil speech on the target device.

`vercel.json` routes application paths to the single-page app. A successful local build does not by itself confirm that the live deployment is updated.

## Project structure

```text
src/core/             Pose processing, calibration, posture features, rep rules
src/ml/               Random Forest classifier and exported model
src/report/           PDF progress reports
src/storage/          Supabase profile and session persistence
src/ui/               Screens, session flow, language text, and speech cues
src/styles/           Shared responsive styles
public/models/        Pose Landmarker model
public/wasm/          MediaPipe runtime files
supabase/migrations/  Database schema changes
```

## Safety and privacy

NeuroAlign is intended for practice and demonstration, not clinical decision-making. Its posture measurements, model labels, and draft plan rules have not been established as clinically valid. Review exercise plans with a qualified clinician. Do not commit passwords, API secrets, personal health information, or identifiable camera footage to this repository.
