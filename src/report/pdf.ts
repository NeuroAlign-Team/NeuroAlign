import { jsPDF } from "jspdf";
import type { SessionSummary, Side } from "../types";

interface ReportOptions {
  modeName: string;
  exerciseName: string;
  side: Side;
  leanHistory: number[];
}

const ink: [number, number, number] = [32, 56, 80];
const muted: [number, number, number] = [103, 119, 132];
const teal: [number, number, number] = [132, 139, 139];
const pale: [number, number, number] = [242, 240, 230];
const border: [number, number, number] = [218, 218, 209];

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
  doc.text("NeuroAlign  ·  Practice session report  ·  Demo measurements", 16, h - 10);
  doc.text(`${page} / ${pages}`, 194, h - 10, { align: "right" });
}

export async function buildReport(summary: SessionSummary, options: ReportOptions): Promise<Blob> {
  const doc = new jsPDF({ unit: "mm", format: "a4", compress: true });
  const logo = await logoDataUrl();
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const total = summary.trueReps + summary.blockedReps;
  const accepted = total ? Math.round((summary.trueReps / total) * 100) : 0;
  const date = new Intl.DateTimeFormat("en-IN", {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(summary.startedAt));
  const side = options.side === "left" ? "Left arm" : "Right arm";
  const values = options.leanHistory.filter(Number.isFinite);

  const header = () => {
    doc.setFillColor(...ink);
    doc.rect(0, 0, pageWidth, 48, "F");
    doc.setFillColor(...teal);
    doc.rect(0, 0, 3, 48, "F");
    if (logo) {
      doc.setFillColor(228, 225, 208);
      doc.roundedRect(15, 11, 21, 21, 4, 4, "F");
      doc.addImage(logo, "PNG", 17, 13, 17, 17, undefined, "FAST");
    }
    doc.setFont("helvetica", "bold");
    doc.setFontSize(18);
    doc.setTextColor(255, 255, 255);
    doc.text("NeuroAlign", logo ? 42 : 16, 20);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(9);
    doc.setTextColor(228, 225, 208);
    doc.text("PRACTICE SESSION REPORT", logo ? 42 : 16, 27);
    doc.setFillColor(66, 86, 102);
    doc.roundedRect(155, 13, 39, 10, 5, 5, "F");
    doc.setFont("helvetica", "bold");
    doc.setFontSize(7.5);
    doc.setTextColor(242, 240, 230);
    doc.text("DEMO SESSION", 174.5, 19.5, { align: "center" });
    doc.setFont("helvetica", "normal");
    doc.setFontSize(9);
    doc.setTextColor(228, 225, 208);
    doc.text(`${options.modeName}  ·  ${options.exerciseName}`, 16, 39);
    doc.text(`${side}  ·  ${date}`, 194, 39, { align: "right" });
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
  doc.text(intro, 16, 69);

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

  let y = 113;
  doc.setFont("helvetica", "bold");
  doc.setFontSize(12);
  doc.setTextColor(...ink);
  doc.text("Movement trend", 16, y);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(8);
  doc.setTextColor(...muted);
  doc.text("Relative torso-lean signal during the session (app estimate)", 16, y + 6);
  const chart = { x: 16, y: y + 12, w: 178, h: 38 };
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
    doc.setDrawColor(...teal);
    doc.setLineWidth(0.8);
    for (let i = 1; i < values.length; i++) {
      const x1 = chart.x + 8 + ((chart.w - 16) * (i - 1)) / (values.length - 1);
      const x2 = chart.x + 8 + ((chart.w - 16) * i) / (values.length - 1);
      const y1 = chart.y + chart.h - 6 - ((chart.h - 12) * values[i - 1]) / max;
      const y2 = chart.y + chart.h - 6 - ((chart.h - 12) * values[i]) / max;
      doc.line(x1, y1, x2, y2);
    }
    doc.setLineWidth(0.2);
  } else {
    doc.setFontSize(8);
    doc.setTextColor(...muted);
    doc.text("Trend data unavailable", chart.x + chart.w / 2, chart.y + chart.h / 2, { align: "center" });
  }

  y = 174;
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
    doc.text("REP", 20, y + 6);
    doc.text("RESULT / APP FLAG", 38, y + 6);
    doc.text("ARM ANGLE", 124, y + 6);
    doc.text("LEAN", 154, y + 6);
    doc.text("SHOULDER", 174, y + 6);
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
    if (y > pageHeight - 32) {
      drawFooter(doc, doc.getNumberOfPages(), doc.getNumberOfPages() + 1);
      doc.addPage();
      header();
      y = 64;
      doc.setFont("helvetica", "bold");
      doc.setFontSize(12);
      doc.setTextColor(...ink);
      doc.text("Repetition details · continued", 16, y);
      y += 9;
      drawTableHead();
    }
    const result = rep.valid ? "Accepted" : labelReason(rep.reasons);
    doc.setDrawColor(...border);
    doc.line(16, y + 9, 194, y + 9);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8);
    doc.setTextColor(...ink);
    doc.text(String(rep.index).padStart(2, "0"), 20, y + 6);
    doc.setTextColor(...(rep.valid ? [20, 151, 119] as [number, number, number] : [155, 81, 82] as [number, number, number]));
    const resultLines = doc.splitTextToSize(result, 79) as string[];
    doc.text(resultLines.slice(0, 2), 38, y + 6);
    doc.setTextColor(...ink);
    doc.text(`${Math.round(rep.peakArm)}°`, 124, y + 6);
    doc.text(`${Math.round(rep.peakLean)}°`, 154, y + 6);
    doc.text(`${Math.round(rep.peakShrug)}%`, 178, y + 6, { align: "center" });
    y += 10;
  }

  if (y > pageHeight - 44) {
    drawFooter(doc, doc.getNumberOfPages(), doc.getNumberOfPages() + 1);
    doc.addPage();
    header();
    y = 63;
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
  doc.text("This is a demo report with sample measurements, not a clinical assessment.", 21, y + 13);
  doc.text("It does not record pain. No video is included or saved in this report.", 21, y + 18);

  const pages = doc.getNumberOfPages();
  for (let page = 1; page <= pages; page++) {
    doc.setPage(page);
    drawFooter(doc, page, pages);
  }
  return doc.output("blob");
}
