# AGENTS.md - NeuroAlign

You are a coding agent working on NeuroAlign inside a shared GitHub repo with 4 human teammates, each using their own agent. Read this file fully, then read `docs/PLAYBOOK.md` (sections 5 and 6 hold the data contracts and the math spec) before writing code.

## Product
NeuroAlign is a zero-hardware web app (React, TypeScript strict, Vite). It watches home arm exercises through a camera using MediaPipe Pose Landmarker (`@mediapipe/tasks-vision`, loaded from local paths `/wasm` and `/models`). It computes trunk lean, shoulder shrug and arm angle, shows a green/yellow/red border, counts True Reps and Blocked Reps, plays pre-recorded English and Tamil audio cues, and exports a PDF report.
It is a training aid, not a medical device. Never write copy that claims it diagnoses, treats, or is clinically proven.

## Hard rules
1. The data contracts in `src/types.ts` and the function signatures in `docs/PLAYBOOK.md` section 5 never change without a team vote. If a contract looks wrong or impossible, STOP and tell the human. Do not rename or "fix" it silently.
2. Edit only the folders the current human owns (table below). If a task needs a change elsewhere, stop and ask the human to raise it with the owner.
3. Allowed libraries: react, react-dom, @mediapipe/tasks-vision, jspdf, qrcode, vitest. Do NOT add or upgrade packages, and do not edit `package.json`, the lockfile, `vite.config.*`, `tsconfig*` or `.github/`. Only Sridevi changes these. If you need a library, stop and ask.
4. Never commit directly to `main`. Work on a branch named `feat/<area>-<task>` (areas: core, ui, ml, data, report). One task per branch and one pull request per task. Keep pull requests small.
5. Before every commit run `npm test` and `npm run build`. Both must pass. Fix errors you caused. Do not delete or weaken tests to make them pass.
6. Before opening a pull request, run `git pull origin main` into your branch and re-run the checks.
7. Do not store or commit video, images of people, or personal data. Store only numbers.
8. One file at a time. After each file, give the human 3 short steps to test it by hand. Do not write long explanations unless asked.
9. Do not touch `public/wasm`, `public/models` or `public/audio` content. Humans add those files.

## Ownership
| Member | Role | Owns |
|---|---|---|
| Sridevi | M1 Vision Core + repo owner | `src/core`, `src/types.ts`, `tests/core`, `package.json`, lockfile, configs, `.github` |
| Krithick Rajan | M2 Experience | `src/ui` (including `src/ui/App.tsx` and routing), `src/styles` |
| Akshaya | M3-A Data and Collector | `src/pages/Collector.tsx`, `training/data`, `training/README.md` |
| Gopika | M3-B Model and Evaluation | `training/notebooks`, `src/ml`, `training/REPORT.md` |
| Whoever claims it | M4 pool | `src/report`, `src/storage`, `docs`, `public/replay`, deployment files |

`training/REPORT.md` is shared: Akshaya writes the data section, Gopika the results section.

## Stack and commands
- `npm run dev` start the app, `npm test` run vitest once, `npm run build` type-check and build.
- Camera needs HTTPS or localhost. The preview video is mirrored with CSS only. All calculations use the unmirrored coordinates.

## Contracts at a glance
Types live in `src/types.ts`: Mode, Exercise, Light, Side, Reason, Landmark, PoseFrame, Calibration, FrameFeatures, Thresholds, RepEvent, MessageKey, SessionSummary.
Functions: `createPose`, `Calibrator.push`, `computeFeatures`, `PRESETS`, `RepTracker.update`, `predictRep`, `buildReport`, `saveSession`, `listSessions`. Exact signatures are in `docs/PLAYBOOK.md` section 5.

Derived values (use exactly these everywhere):
- `trueReps` = count of RepEvents with `valid === true`; `blockedReps` = count with `valid === false`.
- `formScore` = `Math.round(100 * trueReps / Math.max(1, trueReps + blockedReps))`.
- `maxPainFreeAngle` = the largest `peakArm` among valid reps, rounded to whole degrees, or 0 if there are none.

## Definition of done for any task
- The "Done when" check for the task in `docs/PLAYBOOK.md` is met.
- `npm test` and `npm run build` pass.
- A pull request is open with: what changed, how to test it, and which issue it closes.

## Working with the human
- Start by stating which task you are doing and which files you will create.
- Build against the stubs and fake data first when another member's real code is not merged yet.
- Say clearly what you could not verify (for example real-camera behaviour or phone frame rate). Do not claim it works.
- Never invent measured numbers (accuracy, F1, FPS). Leave placeholders until real results exist.
