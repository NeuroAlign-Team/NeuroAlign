import { jsPDF } from "jspdf";
import type { SessionSummary, Side } from "../types";
import type { PatientPlan } from "../ui/patientPlan";
import type { PatientProfile, SessionCheckin } from "../storage/patient";

interface ReportOptions {
  modeName?: string;
  exerciseName?: string;
  side?: Side;
  position?: "seated" | "standing";
  painBefore?: number;
  checkin?: Pick<SessionCheckin, "painAfter" | "difficulty"> | null;
  leanHistory?: number[];
}

function cleanPdfText(text: string): string {
  return text.replace(/[\u202f\u00a0]/g, " ");
}

function defaultModeName(mode: SessionSummary["mode"]): string {
  return mode === "frozen" ? "Frozen shoulder" : mode === "gym" ? "Gym form" : "Stroke seated";
}

function defaultExerciseName(exercise: SessionSummary["exercise"]): string {
  return exercise === "side_raise" ? "Side lateral raise" : "Front arm raise";
}

function labelPlanExercise(exercise: PatientPlan["exercises"][number]): string {
  return defaultExerciseName(exercise);
}

const ink: [number, number, number] = [11, 23, 38];
const muted: [number, number, number] = [103, 119, 132];
const teal: [number, number, number] = [32, 56, 80];
const pale: [number, number, number] = [255, 253, 244];
const border: [number, number, number] = [218, 222, 226];

async function logoDataUrl(): Promise<string | undefined> {
  try {
    const response = await fetch("/neuroalign-mark.png");
    if (!response.ok) return undefined;
    const blob = await response.blob();
    return await new Promise((resolve) => {
      const reader = new FileReader();
      reader.onload = () => resolve(typeof reader.result === "string" ? reader.result : "");
      reader.onerror = () => resolve("");
      reader.readAsDataURL(blob);
    });
  } catch {
    return undefined;
  }
}

function labelReason(reasons: string[]) {
  if (!reasons.length) return "No form flag";
  return [...new Set(reasons)].map((reason) => ({
    lean: "Torso lean",
    shrug: "Shoulder lift",
    forward: "Torso position",
  }[reason] ?? "Form adjustment needed")).join(", ");
}

function drawFooter(doc: jsPDF, page: number, pages: number) {
  const h = doc.internal.pageSize.getHeight();
  doc.setDrawColor(...border);
  doc.line(16, h - 17, 194, h - 17);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(8);
  doc.setTextColor(...muted);
  doc.text("NeuroAlign  ·  Practice estimate  ·  Not a clinical report", 16, h - 10);
  doc.text(`${page} / ${pages}`, 194, h - 10, { align: "right" });
}

export async function buildReport(summary: SessionSummary, options: ReportOptions = {}): Promise<Blob> {
  const doc = new jsPDF({ unit: "mm", format: "a4", compress: true });
  const logo = await logoDataUrl();
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const total = summary.trueReps + summary.blockedReps;
  const accepted = total ? Math.round((summary.trueReps / total) * 100) : 0;
  const date = cleanPdfText(new Intl.DateTimeFormat("en-IN", {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(summary.startedAt)));
  const resolvedModeName = options.modeName ?? defaultModeName(summary.mode);
  const resolvedExerciseName = options.exerciseName ?? defaultExerciseName(summary.exercise);
  const side = options.side === "left" ? "Left arm" : "Right arm";
  const position = options.position ? (options.position === "standing" ? "Standing" : "Seated") : "Position not recorded";
  const painBefore = Number.isFinite(options.painBefore) ? `${options.painBefore}/10` : "Not recorded";
  const painAfter = options.checkin ? `${options.checkin.painAfter}/10` : "Not recorded";
  const difficulty = options.checkin ? `${options.checkin.difficulty}/4` : "Not recorded";
  const values = (options.leanHistory ?? []).filter(Number.isFinite);

  const header = () => {
    doc.setFillColor(...ink);
    doc.rect(0, 0, pageWidth, 50, "F");
    doc.setFillColor(...teal);
    doc.rect(0, 0, 3, 48, "F");
    if (logo) {
      doc.setFillColor(255, 254, 242);
      doc.roundedRect(15, 11, 21, 21, 4, 4, "F");
      doc.addImage(logo, "PNG", 17, 13, 17, 17, undefined, "FAST");
    }
    doc.setFont("helvetica", "bold");
    doc.setFontSize(18);
    doc.setTextColor(255, 255, 255);
    doc.text("NeuroAlign", logo ? 42 : 16, 20);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(9);
    doc.setTextColor(255, 254, 242);
    doc.text("PRACTICE SESSION REPORT", logo ? 42 : 16, 27);
    doc.setFillColor(66, 86, 102);
    doc.roundedRect(155, 13, 39, 10, 5, 5, "F");
    doc.setFont("helvetica", "bold");
    doc.setFontSize(7.5);
    doc.setTextColor(255, 253, 244);
    doc.text("PRACTICE SUMMARY", 174.5, 19.5, { align: "center" });
    doc.setFont("helvetica", "normal");
    doc.setFontSize(9);
    doc.setTextColor(255, 254, 242);
    doc.text(`${resolvedModeName} - ${resolvedExerciseName}`, 16, 39);
    doc.text(date, 194, 39, { align: "right" });
    doc.setFontSize(8);
    doc.text(`${side} - ${position}`, 16, 46);
  };

  header();
  doc.setTextColor(...ink);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(17);
  doc.text("Session overview", 16, 62);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(9.5);
  doc.setTextColor(...muted);
  const intro = total
    ? `${summary.trueReps} accepted rep${summary.trueReps === 1 ? "" : "s"} and ${summary.blockedReps} rep${summary.blockedReps === 1 ? "" : "s"} flagged for adjustment.`
    : "No completed repetitions were recorded in this session.";
  doc.text(doc.splitTextToSize(intro, 178), 16, 69);

  const metricY = 78;
  const metricW = 41.75;
  const metrics = [
    ["ACCEPTED REPS", String(summary.trueReps), [20, 151, 119] as [number, number, number]],
    ["FLAGGED REPS", String(summary.blockedReps), [185, 82, 83] as [number, number, number]],
    ["ACCEPTANCE RATE", `${accepted}%`, ink],
    ["MAX ACCEPTED ANGLE", `${summary.maxPainFreeAngle}°`, ink],
  ] as const;
  metrics.forEach(([title, value, color], index) => {
    const x = 16 + index * (metricW + 3);
    doc.setDrawColor(...border);
    doc.setFillColor(255, 255, 255);
    doc.roundedRect(x, metricY, metricW, 24, 3, 3, "FD");
    doc.setFont("helvetica", "bold");
    doc.setFontSize(6.6);
    doc.setTextColor(...muted);
    doc.text(title, x + 3.2, metricY + 7);
    doc.setFontSize(17);
    doc.setTextColor(...color);
    doc.text(value, x + 3.2, metricY + 18);
  });

  doc.setFont("helvetica", "bold");
  doc.setFontSize(8.5);
  doc.setTextColor(...ink);
  doc.text(`Pain before: ${painBefore}   Pain after: ${painAfter}   Difficulty: ${difficulty}`, 16, 109);

  let y = 122;
  doc.setFont("helvetica", "bold");
  doc.setFontSize(12);
  doc.setTextColor(...ink);
  doc.text("Movement trend", 16, y);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(8);
  doc.setTextColor(...muted);
  doc.text("Relative torso-lean signal during the session (app estimate)", 16, y + 6);
  const chart = { x: 16, y: y + 12, w: 178, h: 34 };
  doc.setFillColor(250, 252, 252);
  doc.setDrawColor(...border);
  doc.roundedRect(chart.x, chart.y, chart.w, chart.h, 3, 3, "FD");
  doc.setDrawColor(232, 238, 239);
  for (let i = 1; i <= 2; i++) {
    const gy = chart.y + (chart.h * i) / 3;
    doc.line(chart.x + 8, gy, chart.x + chart.w - 7, gy);
  }
  if (values.length > 1) {
    const max = Math.max(1, ...values);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(7);
    doc.setTextColor(...muted);
    doc.text(`Peak: ${Math.round(max)}°`, chart.x + chart.w - 6, chart.y + 5.5, { align: "right" });
    doc.setDrawColor(...teal);
    doc.setLineWidth(0.8);
    for (let i = 1; i < values.length; i++) {
      const x1 = chart.x + 8 + ((chart.w - 16) * (i - 1)) / (values.length - 1);
      const x2 = chart.x + 8 + ((chart.w - 16) * i) / (values.length - 1);
      const y1 = chart.y + chart.h - 6 - ((chart.h - 14) * values[i - 1]) / max;
      const y2 = chart.y + chart.h - 6 - ((chart.h - 14) * values[i]) / max;
      doc.line(x1, y1, x2, y2);
    }
    doc.setLineWidth(0.2);
  } else {
    doc.setFontSize(8);
    doc.setTextColor(...muted);
    doc.text("Trend data unavailable", chart.x + chart.w / 2, chart.y + chart.h / 2, { align: "center" });
  }

  y = 176;
  doc.setFont("helvetica", "bold");
  doc.setFontSize(12);
  doc.setTextColor(...ink);
  doc.text("Repetition details", 16, y);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(8);
  doc.setTextColor(...muted);
  doc.text("Peak values recorded for each repetition", 16, y + 6);
  y += 13;

  const drawTableHead = () => {
    doc.setFillColor(...pale);
    doc.roundedRect(16, y, 178, 9, 2, 2, "F");
    doc.setFont("helvetica", "bold");
    doc.setFontSize(7);
    doc.setTextColor(54, 85, 83);
    doc.text("REP", 18, y + 6);
    doc.text("RESULT / APP FLAG", 32, y + 6);
    doc.text("ARM", 104, y + 6);
    doc.text("LEAN", 122, y + 6);
    doc.text("SHRUG", 140, y + 6);
    doc.text("TIME", 158, y + 6);
    doc.text("RATE", 177, y + 6);
    y += 9;
  };
  drawTableHead();

  const rows = summary.reps.length ? summary.reps : [];
  if (!rows.length) {
    doc.setFont("helvetica", "normal");
    doc.setFontSize(9);
    doc.setTextColor(...muted);
    doc.text("No repetition measurements available.", 20, y + 8);
    y += 14;
  }
  for (const rep of rows) {
    const result = rep.valid ? "Accepted" : labelReason(rep.reasons);
    const resultLines = doc.splitTextToSize(result, 65) as string[];
    const rowHeight = Math.max(10, resultLines.length * 5 + 2);
    if (y + rowHeight > pageHeight - 25) {
      doc.addPage();
      header();
      y = 62;
      doc.setFont("helvetica", "bold");
      doc.setFontSize(12);
      doc.setTextColor(...ink);
      doc.text("Repetition details - continued", 16, y);
      y += 9;
      drawTableHead();
    }
    doc.setDrawColor(...border);
    doc.line(16, y + rowHeight - 1, 194, y + rowHeight - 1);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8);
    doc.setTextColor(...ink);
    doc.text(String(rep.index).padStart(2, "0"), 18, y + 6);
    doc.setTextColor(...(rep.valid ? [20, 151, 119] as [number, number, number] : [155, 81, 82] as [number, number, number]));
    doc.text(resultLines, 32, y + 6);
    doc.setTextColor(...ink);
    doc.text(`${Math.round(rep.peakArm)}°`, 104, y + 6);
    doc.text(`${Math.round(rep.peakLean)}°`, 122, y + 6);
    doc.text(`${Math.round(rep.peakShrug)}%`, 140, y + 6);
    doc.text(`${(rep.durationMs / 1000).toFixed(1)}s`, 158, y + 6);
    doc.text(`${Math.round(rep.riseSpeed)}°/s`, 177, y + 6);
    y += rowHeight;
  }

  if (y + 32 > pageHeight - 20) {
    doc.addPage();
    header();
    y = 62;
  }
  y += 5;
  doc.setFillColor(255, 248, 229);
  doc.setDrawColor(242, 220, 162);
  doc.roundedRect(16, y, 178, 23, 3, 3, "FD");
  doc.setFont("helvetica", "bold");
  doc.setFontSize(8.5);
  doc.setTextColor(105, 78, 28);
  doc.text("Please note", 21, y + 7);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(8);
  doc.text("Movement estimates for practice only; not a clinical assessment or prescription.", 21, y + 13);
  doc.text("Camera video is not saved. Share this summary with your clinician if useful.", 21, y + 18);

  const pages = doc.getNumberOfPages();
  for (let page = 1; page <= pages; page++) {
    doc.setPage(page);
    drawFooter(doc, page, pages);
  }
  return doc.output("blob");
}

export interface ProgressReportEntry {
  session: SessionSummary;
  checkin: SessionCheckin | null;
}

export type ProgressReportTrend = "improving" | "declining" | "steady" | "insufficient";

/** Account-scoped progress summary from the patient's own intake and saved sessions. */
export async function buildProgressReport(input: {
  profile: PatientProfile;
  entries: ProgressReportEntry[];
  plan: PatientPlan | null;
  trend: ProgressReportTrend;
}): Promise<Blob> {
  const { profile, entries, plan, trend } = input;
  const doc = new jsPDF({ unit: "mm", format: "a4", compress: true });
  const logo = await logoDataUrl();
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const sorted = [...entries].sort((a, b) => b.session.startedAt - a.session.startedAt);
  const average = (values: number[]) => values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : 0;
  const latest = sorted.slice(0, 3);
  const latestCheckins = sorted
    .filter((entry): entry is ProgressReportEntry & { checkin: SessionCheckin } => entry.checkin !== null)
    .slice(0, 3);
  const meanForm = latest.length ? average(latest.map(({ session }) => session.formScore)) : null;
  const meanPain = latestCheckins.length ? average(latestCheckins.map(({ checkin }) => checkin.painAfter)) : null;
  const bestAngle = Math.max(profile.baselineAngle, ...sorted.map(({ session }) => session.maxPainFreeAngle));
  const date = cleanPdfText(new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short" }).format(new Date()));
  const conditionName = profile.condition === "frozen" ? "Frozen shoulder" : profile.condition === "stroke" ? "Stroke" : profile.condition === "fracture" ? "Fracture recovery" : "Other";
  const reachName: Record<PatientProfile["reach"], string> = { none: "Not yet", waist: "Waist", chest: "Chest", shoulder: "Shoulder", above: "Above shoulder" };
  const trendName: Record<ProgressReportTrend, string> = {
    improving: "Recent sessions look steadier",
    declining: "Recent sessions have felt harder",
    steady: "Recent sessions look similar",
    insufficient: "More saved sessions and check-ins are needed for a trend",
  };
  const adjustmentName: Record<PatientPlan["adjustment"], string> = {
    initial: "Starting range",
    progress: "Small progression",
    hold: "Hold current target",
    reduce: "Reduced after harder sessions",
    posture: "Posture focus",
    pain: "Reduced for pain",
  };

  const drawProgressHeader = () => {
    doc.setFillColor(...ink);
    doc.rect(0, 0, pageWidth, 43, "F");
    doc.setFillColor(...teal);
    doc.rect(0, 0, 3, 43, "F");
    if (logo) {
      doc.setFillColor(255, 254, 242);
      doc.roundedRect(15, 10, 18, 18, 3, 3, "F");
      doc.addImage(logo, "PNG", 17, 12, 14, 14, undefined, "FAST");
    }
    doc.setFont("helvetica", "bold");
    doc.setFontSize(17);
    doc.setTextColor(255, 255, 255);
    doc.text("NeuroAlign", logo ? 39 : 16, 19);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(9);
    doc.setTextColor(255, 254, 242);
    doc.text("PERSONAL PRACTICE PROGRESS", logo ? 39 : 16, 27);
    doc.text(`Generated ${date}`, 194, 36, { align: "right" });
  };
  drawProgressHeader();

  let y = 56;
  doc.setTextColor(...ink);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(15);
  doc.text("Patient practice summary", 16, y);
  y += 9;
  doc.setFont("helvetica", "normal");
  doc.setFontSize(9);
  doc.setTextColor(...muted);
  doc.text(`${conditionName} - ${profile.side === "left" ? "Left" : "Right"} arm - ${profile.seated ? "Seated" : "Standing"}`, 16, y);
  const intakeSummary = `Reported reach: ${reachName[profile.reach]} - Starting camera range: ${profile.baselineAngle}° - Intake pain: ${profile.painToday}/10`;
  doc.text(doc.splitTextToSize(intakeSummary, 178), 16, y + 6);

  y += 19;
  const metricW = 41.5;
  const metrics = [
    ["SAVED SESSIONS", String(entries.length)],
    ["RECENT FORM AVG.", meanForm === null ? "—" : `${Math.round(meanForm)}%`],
    ["RECENT PAIN AVG.", meanPain === null ? "—" : `${meanPain.toFixed(1)}/10`],
    ["BEST RECORDED RANGE", bestAngle > 0 ? `${bestAngle}°` : "—"],
  ];
  metrics.forEach(([label, value], index) => {
    const x = 16 + index * (metricW + 3);
    doc.setFillColor(250, 252, 252);
    doc.setDrawColor(...border);
    doc.roundedRect(x, y, metricW, 23, 3, 3, "FD");
    doc.setFont("helvetica", "bold");
    doc.setFontSize(6.4);
    doc.setTextColor(...muted);
    doc.text(label, x + 3, y + 7);
    doc.setFontSize(15);
    doc.setTextColor(...ink);
    doc.text(value, x + 3, y + 18);
  });

  y += 34;
  doc.setFont("helvetica", "bold");
  doc.setFontSize(11);
  doc.setTextColor(...ink);
  doc.text("Recent pattern", 16, y);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(9);
  doc.setTextColor(...muted);
  doc.text(trendName[trend], 16, y + 6);
  let planExtraHeight = 14;
  if (plan) {
    const planText = plan.status === "ready"
      ? `Current draft plan: Level ${plan.level} - ${plan.targetAngle}° target - ${plan.reps} reps x ${plan.sets} sets - ${plan.restSeconds}s rest - ${plan.exercises.map(labelPlanExercise).join(", ")} - ${adjustmentName[plan.adjustment]}.`
      : plan.status === "assessment" ? "Current plan: complete the camera range assessment before practice."
        : "Current plan: practice is paused based on the saved intake or range information.";
    const planLines = doc.splitTextToSize(planText, 178) as string[];
    doc.text(planLines, 16, y + 12);
    planExtraHeight = 16 + planLines.length * 4.5;
  }

  y += planExtraHeight;
  if (y > pageHeight - 54) {
    doc.addPage();
    drawProgressHeader();
    y = 56;
  }
  doc.setFont("helvetica", "bold");
  doc.setFontSize(11);
  doc.setTextColor(...ink);
  doc.text("Session history", 16, y);
  y += 5;
  const rows = sorted;
  const drawTableHeader = () => {
    doc.setFillColor(...pale);
    doc.roundedRect(16, y, 178, 9, 2, 2, "F");
    doc.setFont("helvetica", "bold");
    doc.setFontSize(6.5);
    doc.setTextColor(54, 85, 83);
    const columns = [18, 45, 83, 109, 132, 155];
    ["DATE", "MODE / MOVE", "TRUE / FLAG", "FORM", "RANGE", "PAIN / EFFORT"].forEach((label, index) => doc.text(label, columns[index], y + 6));
    y += 10;
  };
  drawTableHeader();
  if (!rows.length) {
    doc.setFont("helvetica", "normal");
    doc.setFontSize(9);
    doc.setTextColor(...muted);
    doc.text("No saved practice sessions are available yet.", 18, y + 7, { maxWidth: 174 });
    y += 15;
  }
  for (const { session, checkin } of rows) {
    if (y > pageHeight - 32) {
      doc.addPage();
      drawProgressHeader();
      y = 56;
      doc.setFont("helvetica", "bold");
      doc.setFontSize(11);
      doc.setTextColor(...ink);
      doc.text("Session history - continued", 16, y);
      y += 5;
      drawTableHeader();
    }
    const shortDate = cleanPdfText(new Intl.DateTimeFormat("en-IN", {
      dateStyle: "short",
      timeStyle: "short",
    }).format(new Date(session.startedAt)));
    const modeShort = session.mode === "frozen" ? "Frozen" : session.mode === "gym" ? "Gym" : "Stroke";
    const move = `${modeShort} - ${session.exercise === "front_raise" ? "Front raise" : "Side raise"}`;
    doc.setDrawColor(...border);
    doc.line(16, y + 8, 194, y + 8);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(7.2);
    doc.setTextColor(...ink);
    doc.text(shortDate, 18, y + 5);
    doc.text(move, 45, y + 5);
    doc.text(`${session.trueReps} / ${session.blockedReps}`, 83, y + 5);
    doc.text(`${session.formScore}%`, 109, y + 5);
    doc.text(`${session.maxPainFreeAngle}°`, 132, y + 5);
    doc.text(checkin ? `${checkin.painAfter}/10 - ${checkin.difficulty}/4` : "Not recorded", 155, y + 5);
    y += 9;
  }
  if (y + 32 > pageHeight - 20) {
    doc.addPage();
    drawProgressHeader();
    y = 56;
  }
  y += 7;
  doc.setFillColor(255, 248, 229);
  doc.setDrawColor(242, 220, 162);
  doc.roundedRect(16, y, 178, 25, 3, 3, "FD");
  doc.setFont("helvetica", "bold");
  doc.setFontSize(8);
  doc.setTextColor(105, 78, 28);
  doc.text("Please note", 21, y + 7);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(7.5);
  doc.text("This is an app-generated practice summary, not a clinical report or exercise prescription.", 21, y + 13);
  doc.text("Discuss changes or concerns with a qualified clinician. Camera video is not stored.", 21, y + 19);

  const pages = doc.getNumberOfPages();
  for (let page = 1; page <= pages; page++) {
    doc.setPage(page);
    drawFooter(doc, page, pages);
  }
  return doc.output("blob");
}
