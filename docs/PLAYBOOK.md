> **As-Built Implementation Note:** This file preserves the Day-1 hackathon playbook and data contracts. In the shipped web application: (1) movement-quality classification uses a 300-tree **Random Forest** (`src/ml/model.json`) rather than Logistic Regression; (2) audio guidance uses the browser **Web Speech API** (English and Tamil) with no pre-recorded `public/audio` MP3 files; (3) the `/collector` route and Replay Mode (`public/replay`) are omitted from the web app; and (4) Supabase account authentication, patient intake baselines, and post-session check-ins were added.

**Version 2, for a 4-member team working with their own Codex agents and GitHub.** Build window: Sunday night 6 December (setup only), then Monday 7 to Thursday 10 December 2026. Product Expo: Friday 11 December 2026. NeuroAlign is a zero-hardware web app that watches home arm exercises through a camera and blocks reps done with body compensation.

**What changed from version 1:** an AGENTS.md replaces "paste the Context Pack"; the contracts and stubs are committed first by one person; shared files and dependencies have one owner; formScore and maxPainFreeAngle are defined; the schedule starts Monday; CI enforces the build rule; the top-level ml/ folder is renamed training/ to avoid confusion with src/ml; a Git workflow, ready-to-use Codex prompts and a human-only task list are added.

# 0. Read This First

- This document is the single source of truth. Copy it into the repo as docs/PLAYBOOK.md (a Markdown copy is supplied) and commit AGENTS.md (Appendix A) at the repo root. Every agent reads both before doing anything.

- Three team rules: (1) the data contracts in section 5 never change without a team vote; (2) each member edits only the folders they own; (3) code reaches main only through a pull request that passes CI (npm test and npm run build).

- Only Sridevi changes package.json, the lockfile, configs and .github. Everyone else asks her through an Issue labelled deps.

- NeuroAlign is a training aid, not a medical device. Never claim it diagnoses or treats anything.

- Idea status: published research already describes smartphone MediaPipe feedback for trunk compensation. Present NeuroAlign as an accessible, India-focused implementation (Tamil voice, simple report, three modes, plus a trained classifier you built), not as a new invention.

- Codex writes code; people do the things code cannot (recording data, recording Tamil audio, real-device testing, Vercel and GitHub settings, rehearsal). Appendix C lists them so nothing is forgotten.

# 1. Final Scope (Locked)

## Must have (MVP)

1.  Live camera with MediaPipe skeleton overlay at 20 FPS or better on a laptop.

2.  A 3-second calibration of the user’s upright posture.

3.  Two exercises: Front Arm Raise and Side Lateral Raise.

4.  Detection of sideways trunk lean and shoulder shrug (the two patterns a front camera sees reliably).

5.  Green, yellow and red border with a True Rep counter and a Blocked Rep counter.

6.  English and Tamil audio cues.

7.  Session summary and a one-click PDF report.

8.  Three modes (Stroke Seated, Frozen Shoulder, Gym Form) that change threshold presets.

9.  A public HTTPS link, a QR code, and a Replay Mode that runs on a recorded video if the camera or lighting fails at the Expo.

**Should have:** a trained rep classifier shown as an “ML check” next to the rule result; session history; forward lean from an optional side view.

**Stretch (cut first):** offline PWA, therapist threshold editor, WhatsApp share button.

**Not building:** accounts, cloud database, video upload, multi-person tracking, any medical claim.

**Demo promise:** a judge lifts an arm while leaning, the screen turns red, the rep is blocked and a voice says how to fix it. The same judge lifts cleanly and the rep counts. A report appears at the end.

**Cut line:** if the end-to-end loop (camera, light, rep count, summary) is not working by Tuesday 12:00, everyone stops other work to fix it, and the classifier and history become stretch.

# 2. Team and Ownership

| **Member**             | **Role**                                | **Owns (folders and files)**                                                 | **Delivers**                                                                                                |
|------------------------|-----------------------------------------|------------------------------------------------------------------------------|-------------------------------------------------------------------------------------------------------------|
| Sridevi                | M1 Vision Core and repo owner           | src/core, src/types.ts, tests/core, package.json, lockfile, configs, .github | Repo setup, contracts and stubs, pose wrapper, feature math, calibration, rep state machine, unit tests, CI |
| Krithick Rajan         | M2 Experience                           | src/ui (including App.tsx and routing), src/styles                           | All screens, camera view, overlay, traffic-light border, language and audio hooks                           |
| Akshaya                | M3-A Data and Collector                 | src/pages/Collector.tsx, training/data, training/README.md                   | Collector page, recording sessions, labelled dataset, data section of the accuracy report                   |
| Gopika                 | M3-B Model and Evaluation               | training/notebooks, src/ml, training/REPORT.md (results section)             | Colab training, evaluation, model.json, browser classifier, results section of the accuracy report          |
| Whoever finishes first | M4 Report, Ship and Story (shared pool) | src/report, src/storage, docs, deployment files, public/replay               | PDF report, history, Vercel deploy, QR, Replay Mode, README, QA, slides, audio clips                        |

**AI platform rule:** every member works with their own Codex agent, started in their clone of the repo so it reads AGENTS.md automatically. Use the prompts in section 9. Ask for one file at a time. Never let an agent edit another member’s folders.

**Hand-offs:** Sridevi commits types.ts, the function stubs and PRESETS to main in the first hour (section 3, step 3). Krithick, Akshaya and Gopika build against those stubs using fake data until the real logic merges. Akshaya and Gopika hand off through the agreed CSV columns. The Collector page uses core/ directly (pose, calibration, features, rep tracker), not the UI hook useSession, so it does not wait for the UI.

**Shared files:** Dependencies and configs: Sridevi only. Routing in App.tsx: Krithick only. The /collector route is created as a stub in the Day-1 commit and points at src/pages/Collector.tsx, which Akshaya fills in.

## 2.1 M3 ML and Data: The Smart Training (Akshaya and Gopika)

M3 teaches the app to tell correct reps from compensated ones. It has four jobs: build a hidden page to record workout data, collect and organise the dataset, train the model in Google Colab and export it as a JSON file, and write a report that shows how accurate it is. Two people share M3, split along one clean seam: the CSV files in training/data.

| **Task**                                                                      | **Owner**                                  | **Output**                                             | **Done when**                                                  |
|-------------------------------------------------------------------------------|--------------------------------------------|--------------------------------------------------------|----------------------------------------------------------------|
| Hidden collector page /collector                                              | Akshaya                                    | src/pages/Collector.tsx with CSV and JSON download     | Each completed rep becomes one CSV row with the agreed columns |
| Recording sessions (all four members, 20 minutes each, Tuesday and Wednesday) | Akshaya runs, everyone records             | training/data/\<code\>\_\<session\>.csv                | About 800 labelled reps, bad reps removed                      |
| Data README: protocol, labels, consent text, limits                           | Akshaya                                    | training/README.md                                     | A teammate can repeat the recording                            |
| Colab notebook: load, train, compare models                                   | Gopika                                     | training/notebooks/train.ipynb                         | Runs top to bottom without edits                               |
| Leave-one-person-out evaluation and rule baseline                             | Gopika                                     | Per-class precision, recall, F1 and a confusion matrix | Numbers match the slides                                       |
| Export and browser classifier                                                 | Gopika                                     | src/ml/model.json, src/ml/classifier.ts                | predictRep returns probabilities                               |
| Accuracy report                                                               | Akshaya writes data, Gopika writes results | training/REPORT.md                                     | One page with honest limits                                    |

**CSV columns (frozen by this playbook):** participant, session, label, peakLean, peakShrug, minTorso, peakArm, durationMs, riseSpeed, mode, exercise. Participant codes are SRI, KRI, AKS and GOP. Until real data arrives, Gopika builds the notebook on a small fake CSV with the same columns. Changing a column needs a team vote.

**Review pairs:** Sridevi and Krithick Rajan review each other’s pull requests (core to UI). Akshaya and Gopika review each other’s (data to model). Pool tasks are reviewed by whoever is free.

**M4 work is a shared pool.** Whoever finishes their own task first claims the next unclaimed one from the list below.

| **Order** | **M4 task**                                                                                                                              | **Folder**    | **Needed by**       |
|-----------|------------------------------------------------------------------------------------------------------------------------------------------|---------------|---------------------|
| 1         | Connect the repo to Vercel so every pull request gets a preview link (human task)                                                        | deployment    | Mon 7 Dec           |
| 2         | English and Tamil audio clips and script lines. Default owner: Gopika, with a second Tamil speaker reviewing. Change on Day 1 if needed. | public/audio  | Tue 8 Dec           |
| 3         | PDF report: buildReport(s)                                                                                                               | src/report    | Tue 8 Dec           |
| 4         | QA checklist, rounds on phone and laptop                                                                                                 | docs          | Tue 8 and Wed 9 Dec |
| 5         | Session history storage                                                                                                                  | src/storage   | Wed 9 Dec           |
| 6         | Replay Mode with a recorded demo video                                                                                                   | public/replay | Wed 9 Dec           |
| 7         | README and slides draft                                                                                                                  | docs          | Wed 9 Dec           |
| 8         | QR code page, final deploy and offline backup                                                                                            | deployment    | Thu 10 Dec          |

**Claim rules:** assign the task to yourself on the Issues board before you start, so two people never do the same one. Take a pool task only when your own Done-when check is met, or you are blocked waiting on a teammate. If a task is still unclaimed on the day it is needed, the next free person takes it.

# 3. Setup (60 to 90 Minutes, Do In Order)

1.  **GitHub (Sridevi, human).** Create the repo, add all four members as collaborators. Branch protection for main: require a pull request, require one approval, require the ci check to pass. Create an Issues board with columns To do, Doing, Review, Done, and a deps label.

2.  **Scaffold (Sridevi, with Codex).** Run npm create vite@latest neuroalign -- --template react-ts, then cd neuroalign, npm i, npm i @mediapipe/tasks-vision jspdf qrcode, npm i -D vitest. Add "test": "vitest run" to package.json scripts. Create the folders in section 4. Copy this playbook to docs/PLAYBOOK.md, add AGENTS.md at the root (Appendix A) and .github/workflows/ci.yml (Appendix B). Commit and push to main.

3.  **Contracts commit (Sridevi, with Codex, before anyone else codes).** Ask Codex to create src/types.ts exactly as section 5, stub files for every function signature in section 5 that return fake or throwing placeholders, core/thresholds.ts with PRESETS from the table in section 6, and a stub src/ui/App.tsx that shows a placeholder and renders src/pages/Collector.tsx when the path is /collector. Push to main. This unblocks the other three.

4.  **Everyone.** git clone, npm i, npm run dev, npm test, npm run build. Confirm all work. Start Codex inside the clone.

5.  **Offline assets (human, important).** The MediaPipe web guide loads the WASM files from a CDN and needs a model file. For the Expo, do not depend on the internet: copy node_modules/@mediapipe/tasks-vision/wasm into public/wasm, and download the Pose Landmarker model (.task file, Lite variant first) from the Models section of the official Pose Landmarker page into public/models/. Load both from local paths. Codex sandboxes often have no internet, so a person does this.

6.  **Branches.** feat/core-\* (M1), feat/ui-\* (M2), feat/data-\* and feat/ml-\* (M3), feat/report-\* (M4). Small pull requests, at least one teammate reviews.

7.  **Vercel (human).** Import the GitHub repo. Every push to main deploys, and each pull request gets a preview link. Camera access needs HTTPS, which Vercel provides.

8.  **Colab (human).** Keep notebooks in training/notebooks. In Colab use File, Open notebook, GitHub tab to open from the repo, then save a copy to Drive. Store recordings in a shared Drive folder named NeuroAlign-data, and commit CSVs to training/data while they are small.

9.  **Rhythm.** Three fixed check-ins daily: 9:00 am plan, 1:30 pm blockers, 8:00 pm integration window when everyone merges and runs the app together.

10. **Test devices.** One Android phone with Chrome, one laptop with Chrome, and one backup laptop.

## 3.1 Git workflow (every member, every task)

1.  git checkout main && git pull

2.  git checkout -b feat/\<area\>-\<task\> (small, focused: one task per branch).

3.  Work and commit only inside your own folders.

4.  Before opening a pull request: git pull origin main into your branch, then npm test and npm run build. Fix any errors.

5.  Open the pull request: what changed, how to test, which issue it closes. A teammate reviews and merges. Delete the branch after merging.

6.  Everyone pulls main at least once a day, and again before the 8 pm integration window.

7.  If main breaks, revert that one pull request first, debug second. At each evening integration that passes, tag it: git tag day2-working && git push --tags.

Dependencies: if you need a library or a config change, open an Issue labelled deps. Sridevi handles it within the hour. Do not edit package.json yourself.

# 4. Repository Structure

> neuroalign/
>
> AGENTS.md .github/workflows/ci.yml
>
> public/ wasm/ models/ audio/en/ audio/ta/ replay/demo.mp4
>
> src/
>
> types.ts (M1, read-only for others)
>
> core/ pose.ts features.ts calibration.ts stateMachine.ts thresholds.ts
>
> ml/ classifier.ts model.json
>
> ui/ App.tsx screens/ components/ hooks/useSession.ts i18n.ts audio.ts
>
> report/pdf.ts
>
> storage/history.ts
>
> pages/Collector.tsx
>
> tests/core/\*.test.ts
>
> training/ notebooks/ data/ README.md REPORT.md (was top-level ml/ in v1)
>
> docs/ README.md PLAYBOOK.md

# 5. Data Contracts (The Glue Between Four Agents)

Nobody changes these alone. src/types.ts is created from this block exactly.

> // src/types.ts
>
> export type Mode = 'stroke' \| 'frozen' \| 'gym';
>
> export type Exercise = 'front_raise' \| 'side_raise';
>
> export type Light = 'green' \| 'yellow' \| 'red';
>
> export type Side = 'left' \| 'right';
>
> export type Reason = 'lean' \| 'shrug' \| 'forward';
>
> export interface Landmark { x: number; y: number; z: number; visibility: number }
>
> export interface PoseFrame { image: Landmark\[\]; world: Landmark\[\]; t: number }
>
> export interface Calibration {
>
> shoulderWidth: number; torsoLen: number; trunkAngle0: number;
>
> shoulderTilt0: number; earShoulder0: number; side: Side; ok: boolean;
>
> }
>
> export interface FrameFeatures {
>
> t: number; trunkLean: number; shoulderTilt: number; shrugPct: number;
>
> torsoRatio: number; armAngle: number; visible: boolean; hipsFallback: boolean;
>
> }
>
> export interface Thresholds {
>
> leanYellow: number; leanRed: number; shrugYellow: number; shrugRed: number;
>
> torsoYellow: number; torsoRed: number; targetAngle: number; resetAngle: number;
>
> }
>
> export interface RepEvent {
>
> index: number; t: number; valid: boolean; reasons: Reason\[\];
>
> peakArm: number; peakLean: number; peakShrug: number; minTorso: number;
>
> durationMs: number; riseSpeed: number; mlLabel?: string;
>
> }
>
> export type MessageKey = 'good_form' \| 'keep_shoulders_down' \| 'lean_left' \|
>
> 'lean_right' \| 'straighten_back' \| 'lift_higher' \| 'rep_counted' \|
>
> 'rep_blocked' \| 'move_into_view';
>
> export interface SessionSummary {
>
> id: string; startedAt: number; mode: Mode; exercise: Exercise;
>
> lang: 'en' \| 'ta'; reps: RepEvent\[\]; trueReps: number; blockedReps: number;
>
> formScore: number; maxPainFreeAngle: number;
>
> }

## Function signatures (stubs committed first)

- core/pose.ts: createPose(): Promise\<{ detect(video: HTMLVideoElement, tMs: number): PoseFrame \| null }\>

- core/calibration.ts: class Calibrator { push(f: PoseFrame, side: Side): { progress: number; done: boolean; cal?: Calibration } }

- core/features.ts: computeFeatures(f: PoseFrame, cal: Calibration): FrameFeatures

- core/thresholds.ts: PRESETS: Record\<Mode, Record\<Exercise, Thresholds\>\>

- core/stateMachine.ts: class RepTracker { constructor(th: Thresholds, onRep: (r: RepEvent) =\> void); update(f: FrameFeatures): { light: Light; phase: string; message?: MessageKey } }

- ml/classifier.ts: predictRep(r: RepEvent): { label: string; probs: Record\<string, number\> }

- report/pdf.ts: buildReport(s: SessionSummary): Blob

- storage/history.ts: saveSession(s), listSessions()

## Derived values (new in v2: use exactly these everywhere)

- trueReps = number of RepEvents with valid === true. blockedReps = number with valid === false.

- formScore = Math.round(100 \* trueReps / Math.max(1, trueReps + blockedReps)).

- maxPainFreeAngle = the largest peakArm among valid reps, rounded to whole degrees, or 0 if there are none.

- The UI summary, the PDF and the history all use these same definitions. Put the helper in core/ so there is one copy.

## Model file shape (\`src/ml/model.json\`)

> { "classes": \["clean","lean","shrug","combined"\],
>
> "features": \["peakLean","peakShrug","minTorso","peakArm","durationMs","riseSpeed"\],
>
> "mean": \[\], "std": \[\], "coef": \[\[\]\], "intercept": \[\] }

# 6. Math and Logic Spec (Sridevi Builds, Everyone Reads)

Landmarks used (MediaPipe Pose, 33 points): 7 left ear, 8 right ear, 11 and 12 shoulders, 13 and 14 elbows, 15 and 16 wrists, 23 and 24 hips. The pose task returns normalised image landmarks and world landmarks in metres with the hip midpoint as the origin, plus a visibility score.

**Pixel correction:** image landmarks are normalised, so multiply x by video width and y by video height before computing angles.

## Features

- Mid points: Sm = mid-shoulder, Hm = mid-hip, Em = mid-ear.

- trunkLean (degrees, 0 is upright): atan2(Sm.x - Hm.x, Hm.y - Sm.y) minus trunkAngle0. If hip visibility is below 0.5 (hips hidden by a table), use the head-shoulder fallback atan2(Em.x - Sm.x, Sm.y - Em.y) and set hipsFallback = true.

- shoulderTilt: atan2(SR.y - SL.y, SR.x - SL.x) minus shoulderTilt0.

- shrugPct: active-side ear-to-shoulder distance divided by shoulder width, compared with the calibrated value: (earShoulder0 - ratio) / earShoulder0 \* 100.

- torsoRatio: \|Sm - Hm\| / torsoLen. A value below 1 hints at a forward lean. Low reliability from the front, so show it as a hint, not a block.

- armAngle: use world landmarks. Angle between the vector shoulder-to-hip and shoulder-to-wrist in 3D: 0 degrees is arm down, 90 is horizontal. Image-plane angles break when the arm points at the camera during a front raise.

- Smoothing: exponential moving average with alpha 0.4 on all features. If a needed landmark has visibility below 0.5, set visible = false and pause the tracker.

## Starting thresholds (guesses, tuned with M3 data)

| **Mode**        | **leanY / leanR (deg)** | **shrugY / shrugR (%)** | **target / reset (deg)** |
|-----------------|-------------------------|-------------------------|--------------------------|
| Stroke Seated   | 6 / 10                  | 8 / 14                  | 60 / 20                  |
| Frozen Shoulder | 5 / 8                   | 6 / 10                  | 70 / 20                  |
| Gym Form        | 4 / 7                   | 5 / 8                   | 90 / 20                  |

**Light logic:** red when any measure is at or above its red limit for at least 150 ms; yellow at or above its yellow limit; otherwise green. A red clears only after 300 ms below the limit (hysteresis).

**Rep state machine:** IDLE (arm below reset) to LIFTING (arm rising above reset) to AT_TOP (arm at or above target) to LOWERING (arm falls 10 degrees below target) to IDLE. If any red occurred during the rep, mark it invalid and record the reasons. A rep counts as blocked only if the arm reached at least 60% of the target; smaller wiggles are ignored. Emit one RepEvent per completed attempt.

**Cue rules:** at most one spoken cue every 4 seconds, and never the same cue within 8 seconds. Map lean to lean_left or lean_right by the sign of trunkLean after accounting for the mirrored preview (a classic bug: the display is mirrored with CSS, but calculations use unmirrored coordinates).

**Weak side:** the user picks Left or Right in setup. Do not auto-detect it.

**Real-camera check (human):** unit tests use synthetic landmarks and will not catch a swapped left/right sign or a wrong angle on a real webcam. Sridevi checks lean direction, shrug and arm angle live before merging the state machine.

# 7. Screens and UX Spec (Krithick Rajan Builds)

Design: calm clinical look, large type (minimum 18 px), buttons at least 56 px tall, high contrast. Colours: green \#1f9d6b, yellow \#f2b705, red \#d64545, deep teal \#0f4c5c for headers. Works in portrait on a phone and landscape on a laptop.

1.  **Welcome and safety:** one-line purpose, a clear note that this is a training aid, “seated, stable chair, someone nearby for stroke recovery”, and a Start button that also unlocks audio (mobile browsers need a tap before sound).

2.  **Setup:** mode, exercise, weak arm (Left or Right), language (English or Tamil).

3.  **Placement guide:** simple drawing and text: phone propped about 1.5 to 2 metres away, head to hips in frame, light in front of you, plain background.

4.  **Calibration:** “Sit tall for 3 seconds” with a progress ring. Fail with a clear message if landmarks are not visible or the person moves.

5.  **Exercise:** mirrored video with skeleton overlay, a thick coloured border for the light, big counters for True Reps and Blocked Reps, an instruction line, and an arm-angle gauge. Show the rule verdict, and the ML check chip when available.

6.  **Summary:** True Reps, Blocked Reps, Form Score, Max Pain-Free Angle (definitions in section 5), a small chart of lean over time, and buttons for Download PDF and New Session.

7.  **History:** list of saved sessions (stretch).

**Audio:** every MessageKey has an English and a Tamil clip in public/audio. Use these clips as the primary source. Use the browser’s speech synthesis only as a bonus if a Tamil voice is installed, because browsers expose different voices per device, voices load asynchronously, and some mobile browsers need a tap first. Until the real clips exist, the UI uses placeholder silent files with the same names so nothing breaks.

# 8. Machine Learning Spec (Akshaya and Gopika Build)

Goal: a small classifier that labels each rep as clean, lean, shrug or combined, compared honestly against the rule-based verdict.

**Collector page** (/collector, hidden route): choose participant ID and class label, run the core pipeline, and for every completed rep download one CSV row with the fields participant, session, label, peakLean, peakShrug, minTorso, peakArm, durationMs, riseSpeed, mode, exercise.

## Recording protocol

- 4 people, 4 classes, 25 reps per class, 2 sessions with different lighting or distance. That gives about 800 reps.

- Mix seated and standing, both arms, different shirts.

- A teammate watches each recording and rejects mislabelled reps.

- Record healthy teammates imitating compensation. State this limit in your report. Never call this patient data.

- Every person recorded gives consent first (a short written line in training/README.md). Store only numbers, never video.

## Training (Colab)

1.  Clone the repo and load all CSVs from training/data.

2.  Standardise features. Train logistic regression and a random forest.

3.  Validate with leave-one-person-out cross-validation (train on three people, test on the fourth). This is the honest test and the strongest point for your resume.

4.  Report precision, recall and F1 per class, and a confusion matrix. Also report the rule-based thresholds on the binary question clean versus compensated, as the baseline.

5.  Export the logistic regression mean, std, coef and intercept to src/ml/model.json. The browser only needs a dot product and a softmax, so no extra ML library is required.

6.  If the classifier does not beat the rules, say so, and present it as a complementary check. Honest results beat inflated ones.

Use the data twice: after training, tune the starting thresholds in section 6 from the clean and compensated distributions, then send the new numbers to Sridevi as a pull request.

# 9. Codex Prompt Library

Each member starts Codex inside their clone, so AGENTS.md loads automatically. If your Codex does not load it, say “Read AGENTS.md and docs/PLAYBOOK.md first” at the start.

## 9.1 Kickoff prompt (everyone, for every task)

> Read AGENTS.md and docs/PLAYBOOK.md (sections 5 and 6 are the contracts and math).
>
> I am \<NAME\>, role \<ROLE\>. Create branch feat/\<area\>-\<task\>.
>
> Do ONLY the task below, one file at a time, only in the folders I own.
>
> When a file is done: run npm test and npm run build, fix errors you caused,
>
> commit, then give me 3 short steps to test it by hand.
>
> If a contract looks wrong or impossible, or you need a new package, STOP and tell me.
>
> Never claim something works if you could not run it. Say what you could not verify.
>
> TASK: \<paste the task prompt from 9.2 to 9.7\>

## 9.2 Sridevi: repo and contracts (Day 1, first hour)

> You are setting up the repo. 1) Create src/types.ts exactly as section 5. 2) Create stub files
>
> for every function signature in section 5 (placeholders or fake data, strict TypeScript,
>
> no behaviour yet). 3) Create core/thresholds.ts with PRESETS from the section 6 table, for
>
> both exercises. 4) Create a helper in core/ that computes trueReps, blockedReps, formScore and
>
> maxPainFreeAngle from RepEvent\[\] using the derived values in section 5, with vitest tests.
>
> 5\) Create src/ui/App.tsx stub: placeholder page, and render src/pages/Collector.tsx when
>
> the path is /collector. 6) Add the vitest test script and make npm test and npm run build pass.

## 9.3 Sridevi: M1 Vision Core

> You are M1. Build, in this order, with vitest unit tests for each:
>
> 1\) core/features.ts: pure functions using the section 6 formulas (image landmarks scaled by
>
> video width and height; armAngle from world landmarks; EMA smoothing; hip-visibility
>
> fallback). Tests with synthetic landmarks: upright, 12-degree lean, 15% shrug.
>
> 2\) core/calibration.ts: collect frames for 3 seconds, reject if visibility is low or the
>
> person moves more than 3% of shoulder width, return Calibration.
>
> 3\) core/stateMachine.ts: RepTracker with the rep state machine, 150 ms red debounce and
>
> 300 ms release, cue rate limits. Tests with fake feature streams: clean rep counts, lean
>
> rep is blocked with reason 'lean', small wiggle is ignored, shrug rep is blocked.
>
> 4\) core/pose.ts: createPose() using FilesetResolver.forVisionTasks('/wasm') and
>
> PoseLandmarker.createFromOptions with modelAssetPath '/models/pose_landmarker_lite.task',
>
> runningMode VIDEO, numPoses 1, using detectForVideo and returning image and world landmarks.
>
> Done when: npm test passes and a console demo prints features from a webcam.

## 9.4 Krithick Rajan: M2 Experience

> You are M2. Build the screens in section 7 with src/ui/hooks/useSession.ts that wires
>
> camera -\> createPose -\> Calibrator -\> computeFeatures -\> RepTracker and exposes: phase,
>
> light, trueReps, blockedReps, armAngle, message, summary. FIRST build a mock mode that feeds
>
> fake FrameFeatures (a timer producing clean, leaning and shrugging reps) so the UI works
>
> before M1 finishes. Requirements: mirrored video via CSS only, canvas skeleton overlay, thick
>
> border in the light colour, minimum 18 px text, 56 px buttons, visible focus, reduced motion
>
> respected, English and Tamil strings in i18n.ts, audio.ts that plays /audio/{lang}/{key}.mp3
>
> and never repeats a cue within 8 s, and a Start button that unlocks audio. Handle: camera
>
> permission denied, no person in view, low light message. Use the shared helper for the summary values.
>
> Done when: all 7 screens work in mock mode on a phone-sized and laptop-sized window.

## 9.5 Akshaya: M3-A Data and Collector

> You are Akshaya. Build, one file at a time:
>
> 1\) src/pages/Collector.tsx (route /collector, hidden): choose participant code (SRI, KRI,
>
> AKS, GOP), class (clean, lean, shrug, combined), mode and exercise; run the live pipeline
>
> using core/ directly (createPose, Calibrator, computeFeatures, RepTracker), not useSession;
>
> on each completed rep append one row with participant, session, label, peakLean,
>
> peakShrug, minTorso, peakArm, durationMs, riseSpeed, mode, exercise; also store per-frame
>
> values of the 12 landmarks used so features can be recomputed later; offer CSV and JSON
>
> download. Use mock data until the real core merges.
>
> 2\) training/README.md: the recording protocol (4 people, 4 classes, 25 reps per class, 2
>
> sessions), labelling rules, a one-line consent statement, and the honest limit that only
>
> healthy teammates were recorded.
>
> 3\) The data section of training/REPORT.md: who was recorded, reps per class, how bad reps were removed.
>
> Done when: the collector downloads a CSV with the agreed columns, and a teammate can repeat
>
> the recording from the README alone.

## 9.6 Gopika: M3-B Model and Evaluation

> You are Gopika. Build, one file at a time:
>
> 1\) training/notebooks/train.ipynb for Colab: clone the repo, load training/data/\*.csv,
>
> standardise features, train logistic regression and a random forest, run
>
> leave-one-person-out cross-validation, print per-class precision, recall and F1 and a
>
> confusion matrix, compare against a rule baseline on clean versus compensated, and export
>
> mean, std, coef and intercept to src/ml/model.json in the agreed shape. Until real data
>
> arrives, test it on a small fake CSV with the same columns.
>
> 2\) src/ml/classifier.ts predictRep(): standardise, dot product, softmax, with a vitest test
>
> that the probabilities sum to 1.
>
> 3\) The results section of training/REPORT.md: results table, confusion matrix, honest limits.
>
> Done when: model.json loads in the browser and predictRep returns probabilities.

## 9.7 Whoever finishes first: M4 Report, Ship and Story

> I am \<NAME\>, claiming ONE task from the M4 pool (assigned to me on the Issues board).
>
> Do only that task:
>
> \- Audio: Tamil and English script lines for every MessageKey (short, kind, under 8 words),
>
> as a table in docs/ for humans to record. Do not generate fake audio files.
>
> \- PDF: report/pdf.ts using jspdf: title, date, mode, exercise, True Reps, Blocked Reps,
>
> Form Score, Max Pain-Free Angle, a small lean-over-time line drawn with jsPDF lines, a table
>
> of reps with reasons, and the disclaimer line. Signature: buildReport(s: SessionSummary): Blob.
>
> \- History: storage/history.ts using localStorage with try/catch and an empty-state fallback.
>
> \- Replay Mode: play /replay/demo.mp4 through the same pipeline when the camera is unavailable.
>
> \- Docs: docs/README.md (setup, architecture, results placeholders, limitations), a QA
>
> checklist as a markdown table, a slides outline.
>
> \- QR: a page that renders a QR code for the deployed link using the qrcode package.
>
> Done when: the task works on the live link and the issue is closed.

## 9.8 Review and bug-fix templates

> REVIEW: Review this pull request against AGENTS.md and the contracts. List (a) mismatches
>
> with the contracts, (b) bugs, (c) edge cases not handled. Give a minimal patch only. Do not
>
> rewrite the file.
>
> BUG: Expected: ... Actual: ... Steps: ... Console error: ... Relevant file: ...
>
> Give the smallest change that fixes it and one test that would have caught it.

Tip for all four: ask your agent for one file, run it, then commit. Keep pull requests small.

# 10. Schedule With Done-When Checks

| **Day**         | **Sridevi (M1)**                                                               | **Krithick Rajan (M2)**                                          | **Akshaya (M3-A)**                                            | **Gopika (M3-B)**                                   |
|-----------------|--------------------------------------------------------------------------------|------------------------------------------------------------------|---------------------------------------------------------------|-----------------------------------------------------|
| Sun night 6 Dec | Repo, AGENTS.md, CI, contracts and stubs committed (section 3)                 | Pull main, plan screens, i18n skeleton                           | Protocol and consent text draft in training/README.md         | Colab skeleton on a fake CSV                        |
| Mon 7 Dec       | features.ts with tests, calibration, state machine, pose.ts; real-camera check | Screens in mock mode, useSession mock, overlay and border        | Collector page on mock data; copy offline assets with Sridevi | Notebook runs on fake CSV; classifier.ts with test  |
| Tue 8 Dec       | Tune thresholds, fix cue logic. **Loop must work by 12:00**                    | Wire useSession to real pose, summary screen, mode switch, audio | Recording round 1 after 2 pm; check labels                    | Train v1 on round 1, leave-one-person-out results   |
| Wed 9 Dec       | Edge cases, performance on phone                                               | ML check chip, polish, accessibility                             | Recording round 2 (morning), data section of report           | Retrain, export model.json by 6 pm, results section |
| Thu 10 Dec      | Freeze at 2 pm. Bug fixes only                                                 | Bug fixes only                                                   | Final report check, rehearse                                  | Final numbers for slides, rehearse                  |
| Fri 11 Dec      | Expo                                                                           | Expo                                                             | Expo                                                          | Expo                                                |
| Any day         | Claim the next unclaimed M4 task (section 2.1)                                 | Same                                                             | Same                                                          | Same                                                |

**Daily integration window (8 pm):** everyone merges, deploys, and runs the live link on a phone. If the end-to-end loop (camera, light, rep count, summary) breaks, fixing it is the only task until it works. Tag the evening build if it passes.

**Your first 30 minutes right now:** (1) Sridevi creates the repo, runs the scaffold and commits AGENTS.md, CI and the contracts; (2) the others clone and run it; (3) everyone starts Codex in their clone and uses the kickoff prompt with their first task; (4) Sridevi downloads the pose model and copies the WASM folder into public, because her pose file needs it first.

# 11. Quality Checklist

## Functional

- Calibration succeeds in under 5 seconds with a person seated upright.

- A clean lift is green and counts; a 12-degree lean turns red, blocks the rep and shows a reason.

- A shrug is detected; a small wiggle below 60% of target is ignored.

- Left and right messages are correct with the mirrored preview.

- The language switch changes text and audio.

- The PDF downloads and opens on a phone.

- The session survives a page refresh in History (if built).

## Robustness

- Camera permission denied, no person, two people, and low light all show a clear message and do not crash.

- Frame rate stays at 20 FPS or better on the laptop and an average Android phone. If not, switch to the Lite model and lower the video resolution.

- Test with different shirts, a plain and a busy background, daylight and room light, seated and standing.

**Unit tests (vitest):** feature formulas, calibration rejection, state machine scenarios, derived-value helper, classifier softmax output sums to 1. CI runs them on every pull request.

# 12. Deployment and Expo-Day Plan

1.  Deploy main to Vercel and open the link on two phones to confirm camera access works over HTTPS.

2.  Generate a QR code for the link and test it from two different phones. Print it large.

3.  Offline backup: on the demo laptop run npm run build then npm run preview, and keep a phone hotspot ready. Because the WASM and model are local, the app works without venue Wi-Fi.

4.  Keep Replay Mode ready with a clear recording of a teammate demonstrating clean and compensated reps.

5.  Bring chargers and a power strip, disable laptop sleep, set the laptop volume to a clear level, and test the audio in the hall.

6.  Arrive early and test camera, lighting and audio at your stall. Place the camera at chest height, about 1.5 to 2 metres from the standing judge, with the light in front of them.

7.  Use Chrome on the laptop. Do not update anything on Thursday night.

# 13. Safety, Ethics and Claims Policy

**Say:** training aid, wellness support, feedback on posture during practice, designed to be used with a therapist’s guidance, runs on your own device.

**Never say:** diagnoses, treats, clinically proven, medical device, replaces a physiotherapist, or any recovery percentage you did not measure.

- Show the disclaimer on the welcome screen and in the PDF: “NeuroAlign is a training aid, not a medical device. Follow your therapist’s advice and stop if you feel pain.”

- Recording teammates for training data needs their consent. Do not store video; store only numbers.

- Be open about bias: pose tracking varies with lighting, clothing, camera angle, seated posture and wheelchairs. Say it was tested on healthy teammates only.

- The thresholds are starting values from your data, not clinical limits.

# 14. Demo Script, Slides and Questions

## Three-minute demo

1.  **Hook (30 s):** “After a stroke or shoulder injury, people lift the arm by leaning the body. Hand height looks fine, but the arm is not doing the work.”

2.  **Judge test, caught (60 s):** the judge leans and shrugs while lifting. The border turns red, the rep is blocked, and the voice names the fix.

3.  **Judge test, clean (45 s):** the judge lifts cleanly. Green, chime, True Rep 1. Switch the language to Tamil for one rep.

4.  **Report (30 s):** finish the session, show the scorecard and download the PDF.

5.  **Close (15 s):** the leave-one-person-out result and the next step: a pilot with a physiotherapist.

**Six slides:** problem; what exists (be honest about the 2026 research); how NeuroAlign works; the AI and its measured results; privacy and safety; business hypothesis and next steps.

## Likely questions

- **Is this new?** “The idea of camera feedback for trunk compensation is in recent research. Our contribution is a hardware-free, Tamil-first implementation with a classifier we trained and evaluated.”

- **How accurate is it?** Quote your leave-one-person-out numbers, and say the data came from healthy teammates.

- **Is it a medical device?** No, it is a training aid and needs a clinical study before any medical claim.

- **Why not a wearable?** Cost and effort; a camera is already in every phone.

- **Business model?** A free core app and a paid clinic dashboard are hypotheses that still need validation with therapists.

- **Privacy?** Pose extraction runs on the device and no video is stored or uploaded.

# 15. Risks and Fallbacks

| **Risk**                                            | **Fallback**                                                              |
|-----------------------------------------------------|---------------------------------------------------------------------------|
| Venue Wi-Fi fails                                   | Local preview build, phone hotspot, local model and WASM                  |
| Camera or lighting fails                            | Replay Mode with the recorded demo                                        |
| Tamil voice unavailable                             | Pre-recorded Tamil clips, on-screen Tamil text                            |
| Classifier is not better than rules                 | Present it as a complementary check with honest numbers                   |
| Hips hidden by a table                              | Head-shoulder fallback for lean, marked in the UI                         |
| Phone runs slowly                                   | Lite model, lower resolution, demo on the laptop                          |
| A member is unavailable                             | Contracts and small pull requests let anyone pick up a file               |
| Integration breaks late                             | Freeze at 2 pm Thursday and revert to the last working tag                |
| Loop not working by Tuesday noon                    | Everyone fixes it first; classifier and history become stretch            |
| Merge conflicts in shared files                     | Single owner for configs and routing; small pull requests; daily git pull |
| Agent changes a contract or another member’s folder | Reviewer rejects the pull request; AGENTS.md tells agents to stop and ask |

# 16. Resume Bullets and README Outline

## Resume (fill in only measured numbers)

- Built NeuroAlign, a browser-based rehab form coach using MediaPipe Pose that detects trunk lean and shoulder shrug in real time and blocks compensated repetitions.

- Collected and labelled \[N\] repetitions from \[4\] participants and trained a rep classifier; reached \[F1\] macro-F1 under leave-one-person-out validation compared with \[F1\] for rule thresholds.

- Delivered a deployed React and TypeScript web app with English and Tamil audio, an offline-capable build, unit tests, CI and a PDF session report.

**README outline:** problem, demo link and QR, features, architecture diagram, how to run, model and data description, evaluation results, limitations and safety, team and credits.

# 17. Sources

Verify each link and its claim before it goes on a slide. These were not re-checked when this version was written.

- MediaPipe Pose Landmarker web guide: https://developers.google.com/edge/mediapipe/solutions/vision/pose_landmarker/web_js

- Smartphone-based real-time feedback to suppress trunk compensation (Journal of NeuroEngineering and Rehabilitation, July 2026): https://www.ncbi.nlm.nih.gov/pmc/articles/PMC13682079/

- Remote monitoring of algorithm-detected compensation cues during home-based upper-limb training after stroke (Sensors, October 2026): https://www.ncbi.nlm.nih.gov/pmc/articles/PMC13709264/

- Using MediaPipe to track upper-limb reaching movements after stroke (Journal of NeuroEngineering and Rehabilitation, 2025): https://www.ncbi.nlm.nih.gov/pmc/articles/PMC12752325/

Starting thresholds, schedules and pricing ideas in this playbook are working assumptions. Tune them with your own data and verify claims before presenting.

# Appendix A: AGENTS.md (commit at the repo root)

Supplied as a separate file too. Content is identical.

> \# AGENTS.md - NeuroAlign
>
> You are a coding agent working on NeuroAlign inside a shared GitHub repo with 4 human teammates, each using their own agent. Read this file fully, then read \`docs/PLAYBOOK.md\` (sections 5 and 6 hold the data contracts and the math spec) before writing code.
>
> \## Product
>
> NeuroAlign is a zero-hardware web app (React, TypeScript strict, Vite). It watches home arm exercises through a camera using MediaPipe Pose Landmarker (\`@mediapipe/tasks-vision\`, loaded from local paths \`/wasm\` and \`/models\`). It computes trunk lean, shoulder shrug and arm angle, shows a green/yellow/red border, counts True Reps and Blocked Reps, plays pre-recorded English and Tamil audio cues, and exports a PDF report.
>
> It is a training aid, not a medical device. Never write copy that claims it diagnoses, treats, or is clinically proven.
>
> \## Hard rules
>
> 1\. The data contracts in \`src/types.ts\` and the function signatures in \`docs/PLAYBOOK.md\` section 5 never change without a team vote. If a contract looks wrong or impossible, STOP and tell the human. Do not rename or "fix" it silently.
>
> 2\. Edit only the folders the current human owns (table below). If a task needs a change elsewhere, stop and ask the human to raise it with the owner.
>
> 3\. Allowed libraries: react, react-dom, @mediapipe/tasks-vision, jspdf, qrcode, vitest. Do NOT add or upgrade packages, and do not edit \`package.json\`, the lockfile, \`vite.config.\*\`, \`tsconfig\*\` or \`.github/\`. Only Sridevi changes these. If you need a library, stop and ask.
>
> 4\. Never commit directly to \`main\`. Work on a branch named \`feat/\<area\>-\<task\>\` (areas: core, ui, ml, data, report). One task per branch and one pull request per task. Keep pull requests small.
>
> 5\. Before every commit run \`npm test\` and \`npm run build\`. Both must pass. Fix errors you caused. Do not delete or weaken tests to make them pass.
>
> 6\. Before opening a pull request, run \`git pull origin main\` into your branch and re-run the checks.
>
> 7\. Do not store or commit video, images of people, or personal data. Store only numbers.
>
> 8\. One file at a time. After each file, give the human 3 short steps to test it by hand. Do not write long explanations unless asked.
>
> 9\. Do not touch \`public/wasm\`, \`public/models\` or \`public/audio\` content. Humans add those files.
>
> \## Ownership
>
> \| Member \| Role \| Owns \|
>
> \|---\|---\|---\|
>
> \| Sridevi \| M1 Vision Core + repo owner \| \`src/core\`, \`src/types.ts\`, \`tests/core\`, \`package.json\`, lockfile, configs, \`.github\` \|
>
> \| Krithick Rajan \| M2 Experience \| \`src/ui\` (including \`src/ui/App.tsx\` and routing), \`src/styles\` \|
>
> \| Akshaya \| M3-A Data and Collector \| \`src/pages/Collector.tsx\`, \`training/data\`, \`training/README.md\` \|
>
> \| Gopika \| M3-B Model and Evaluation \| \`training/notebooks\`, \`src/ml\`, \`training/REPORT.md\` \|
>
> \| Whoever claims it \| M4 pool \| \`src/report\`, \`src/storage\`, \`docs\`, \`public/replay\`, deployment files \|
>
> \`training/REPORT.md\` is shared: Akshaya writes the data section, Gopika the results section.
>
> \## Stack and commands
>
> \- \`npm run dev\` start the app, \`npm test\` run vitest once, \`npm run build\` type-check and build.
>
> \- Camera needs HTTPS or localhost. The preview video is mirrored with CSS only. All calculations use the unmirrored coordinates.
>
> \## Contracts at a glance
>
> Types live in \`src/types.ts\`: Mode, Exercise, Light, Side, Reason, Landmark, PoseFrame, Calibration, FrameFeatures, Thresholds, RepEvent, MessageKey, SessionSummary.
>
> Functions: \`createPose\`, \`Calibrator.push\`, \`computeFeatures\`, \`PRESETS\`, \`RepTracker.update\`, \`predictRep\`, \`buildReport\`, \`saveSession\`, \`listSessions\`. Exact signatures are in \`docs/PLAYBOOK.md\` section 5.
>
> Derived values (use exactly these everywhere):
>
> \- \`trueReps\` = count of RepEvents with \`valid === true\`; \`blockedReps\` = count with \`valid === false\`.
>
> \- \`formScore\` = \`Math.round(100 \* trueReps / Math.max(1, trueReps + blockedReps))\`.
>
> \- \`maxPainFreeAngle\` = the largest \`peakArm\` among valid reps, rounded to whole degrees, or 0 if there are none.
>
> \## Definition of done for any task
>
> \- The "Done when" check for the task in \`docs/PLAYBOOK.md\` is met.
>
> \- \`npm test\` and \`npm run build\` pass.
>
> \- A pull request is open with: what changed, how to test it, and which issue it closes.
>
> \## Working with the human
>
> \- Start by stating which task you are doing and which files you will create.
>
> \- Build against the stubs and fake data first when another member's real code is not merged yet.
>
> \- Say clearly what you could not verify (for example real-camera behaviour or phone frame rate). Do not claim it works.
>
> \- Never invent measured numbers (accuracy, F1, FPS). Leave placeholders until real results exist.

# Appendix B: CI workflow (\`.github/workflows/ci.yml\`)

> name: ci
>
> on:
>
> pull_request:
>
> push:
>
> branches: \[main\]
>
> jobs:
>
> ci:
>
> runs-on: ubuntu-latest
>
> steps:
>
> \- uses: actions/checkout@v4
>
> \- uses: actions/setup-node@v4
>
> with:
>
> node-version: 20
>
> cache: npm
>
> \- run: npm ci
>
> \- run: npm test
>
> \- run: npm run build

The job is named ci. Mark it as a required check in branch protection. If npm ci fails because the lockfile is out of sync, Sridevi regenerates it.

# Appendix C: Human-only tasks (Codex cannot do these)

| **Task**                                                                 | **Who**                    | **When**                |
|--------------------------------------------------------------------------|----------------------------|-------------------------|
| Create repo, collaborators, branch protection, required ci check         | Sridevi                    | Sun night               |
| Copy WASM folder and download the Pose Landmarker Lite model into public | Sridevi                    | Sun night / Mon morning |
| Connect Vercel and confirm preview links and HTTPS camera on a phone     | M4 claimant                | Mon 7 Dec               |
| Real-camera check: lean direction, shrug, arm angle on a live webcam     | Sridevi                    | Mon 7 Dec               |
| Record data: 4 people, 2 sessions, 20 minutes each, with consent         | Everyone, Akshaya runs     | Tue 8 and Wed 9 Dec     |
| Review and reject mislabelled reps                                       | A teammate per session     | During recording        |
| Open and run the Colab notebook, save to Drive                           | Gopika                     | Tue and Wed             |
| Record Tamil and English audio clips; second Tamil speaker reviews       | Gopika plus reviewer       | By Tue 8 Dec            |
| Record the Replay Mode demo video (clean and compensated reps)           | Any two members            | By Wed 9 Dec            |
| Test on a real Android phone: frame rate, audio unlock, PDF download     | Krithick Rajan and Sridevi | Tue to Wed              |
| Verify source links, tune thresholds from data, write the slides         | Whole team                 | Wed 9 Dec               |
| Print QR, pack chargers, rehearse the 3-minute demo                      | Whole team                 | Thu 10 Dec              |
