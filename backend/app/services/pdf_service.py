"""Server-side A4 PDF report generation service using fpdf2."""

from __future__ import annotations

import re
from datetime import UTC, datetime
from pathlib import Path

from fpdf import FPDF

from app.schemas import ProgressReportRequest, SessionReportRequest

INK = (11, 23, 38)
MUTED = (103, 119, 132)
TEAL = (32, 56, 80)
PALE = (255, 253, 244)
BORDER = (218, 222, 226)
GREEN = (20, 151, 119)
RED = (185, 82, 83)

_CTRL_CHARS_RE = re.compile(r"[\x00-\x1f\x7f-\x9f]+")


def _clean_pdf_text(text: str, *, max_len: int = 120) -> str:
    """Strip control characters and normalize text into safe printable Latin-1."""
    cleaned = _CTRL_CHARS_RE.sub(" ", text or "")
    cleaned = (
        cleaned.replace("\u202f", " ")
        .replace("\u00a0", " ")
        .replace("\u00b7", "-")
        .replace("\u2014", "-")
        .replace("\u2013", "-")
        .replace("\u00b0", " deg")
        .strip()
    )
    ascii_safe = cleaned.encode("latin-1", errors="replace").decode("latin-1")
    return ascii_safe[:max_len]


def _format_timestamp(ts_ms: int) -> str:
    try:
        dt = datetime.fromtimestamp(ts_ms / 1000.0, tz=UTC)
        return dt.strftime("%Y-%m-%d %H:%M UTC")
    except (OverflowError, OSError, ValueError):
        return "Recent session"


def _label_reason(reasons: list[str]) -> str:
    if not reasons:
        return "No form flag"
    mapping = {
        "lean": "Torso lean",
        "shrug": "Shoulder lift",
        "forward": "Torso position",
    }
    seen: list[str] = []
    for reason in reasons:
        label = mapping.get(reason, "Form adjustment needed")
        if label not in seen:
            seen.append(label)
    return ", ".join(seen)


class _NeuroAlignPDF(FPDF):
    def __init__(self, header_title: str, header_subtitle: str, logo_path: Path | None) -> None:
        super().__init__(orientation="P", unit="mm", format="A4")
        self._header_title = header_title
        self._header_subtitle = header_subtitle
        self._logo_path = logo_path if logo_path and logo_path.exists() else None
        self.set_auto_page_break(auto=True, margin=24)

    def header(self) -> None:
        self.set_fill_color(*INK)
        self.rect(0, 0, 210, 44, style="F")
        self.set_fill_color(*TEAL)
        self.rect(0, 0, 3, 44, style="F")
        x_offset = 16
        if self._logo_path is not None:
            self.set_fill_color(255, 254, 242)
            self.rect(15, 10, 20, 20, style="F")
            self.image(str(self._logo_path), x=17, y=12, w=16, h=16)
            x_offset = 41
        self.set_font("Helvetica", "B", 18)
        self.set_text_color(255, 255, 255)
        self.text(x_offset, 19, "NeuroAlign")
        self.set_font("Helvetica", "", 9)
        self.set_text_color(255, 254, 242)
        self.text(x_offset, 26, self._header_title)
        self.text(16, 37, self._header_subtitle)
        self.set_y(52)

    def footer(self) -> None:
        self.set_y(-17)
        self.set_draw_color(*BORDER)
        self.line(16, self.get_y(), 194, self.get_y())
        self.set_y(-13)
        self.set_font("Helvetica", "", 8)
        self.set_text_color(*MUTED)
        self.cell(120, 6, "NeuroAlign  -  Practice estimate  -  Not a clinical report")
        self.cell(58, 6, f"{self.page_no()} / {{nb}}", align="R")


def build_session_pdf(req: SessionReportRequest, brand_mark_path: str | None = None) -> bytes:
    """Render an A4 PDF session report matching NeuroAlign's client PDF content."""
    summary = req.summary
    default_mode = {
        "frozen": "Frozen shoulder",
        "gym": "Gym form",
        "stroke": "Stroke seated",
    }[summary.mode]
    mode_name = _clean_pdf_text(req.mode_name, max_len=60) if req.mode_name else default_mode
    mode_name = mode_name or default_mode
    default_exercise = (
        "Side lateral raise" if summary.exercise == "side_raise" else "Front arm raise"
    )
    exercise_name = (
        _clean_pdf_text(req.exercise_name, max_len=60) if req.exercise_name else default_exercise
    )
    exercise_name = exercise_name or default_exercise
    side_label = "Left arm" if req.side == "left" else "Right arm"
    started_str = _format_timestamp(summary.started_at)
    subtitle = f"{mode_name}  -  {exercise_name}  -  {side_label}  -  {started_str}"

    logo = Path(brand_mark_path) if brand_mark_path else None
    pdf = _NeuroAlignPDF("PRACTICE SESSION REPORT", subtitle, logo)
    pdf.alias_nb_pages()
    pdf.add_page()

    pdf.set_text_color(*INK)
    pdf.set_font("Helvetica", "B", 16)
    pdf.cell(0, 8, "Session overview", new_x="LMARGIN", new_y="NEXT")

    total = summary.true_reps + summary.blocked_reps
    accepted = round((summary.true_reps / total) * 100) if total else 0
    intro = (
        f"{summary.true_reps} accepted rep(s) and {summary.blocked_reps} "
        "rep(s) flagged for adjustment."
        if total
        else "No completed repetitions were recorded in this session."
    )
    pdf.set_font("Helvetica", "", 9.5)
    pdf.set_text_color(*MUTED)
    pdf.cell(0, 6, intro, new_x="LMARGIN", new_y="NEXT")
    pdf.ln(4)

    metrics = [
        ("ACCEPTED REPS", str(summary.true_reps), GREEN),
        ("FLAGGED REPS", str(summary.blocked_reps), RED),
        ("ACCEPTANCE RATE", f"{accepted}%", INK),
        ("MAX ACCEPTED ANGLE", f"{summary.max_pain_free_angle} deg", INK),
    ]
    y0 = pdf.get_y()
    card_w = 42.0
    for idx, (title, value, color) in enumerate(metrics):
        x = 16 + idx * (card_w + 3)
        pdf.set_draw_color(*BORDER)
        pdf.set_fill_color(255, 255, 255)
        pdf.rect(x, y0, card_w, 22, style="FD")
        pdf.set_font("Helvetica", "B", 6.5)
        pdf.set_text_color(*MUTED)
        pdf.text(x + 3, y0 + 6, title)
        pdf.set_font("Helvetica", "B", 15)
        pdf.set_text_color(*color)
        pdf.text(x + 3, y0 + 16, value)
    pdf.set_y(y0 + 30)

    pdf.set_font("Helvetica", "B", 12)
    pdf.set_text_color(*INK)
    pdf.cell(0, 7, "Repetition details", new_x="LMARGIN", new_y="NEXT")
    pdf.set_fill_color(*PALE)
    pdf.set_font("Helvetica", "B", 7.5)
    pdf.set_text_color(54, 85, 83)
    pdf.cell(16, 8, "REP", fill=True)
    pdf.cell(82, 8, "RESULT / APP FLAG", fill=True)
    pdf.cell(28, 8, "ARM ANGLE", fill=True)
    pdf.cell(26, 8, "LEAN", fill=True)
    pdf.cell(26, 8, "SHOULDER", fill=True, new_x="LMARGIN", new_y="NEXT")

    if not summary.reps:
        pdf.set_font("Helvetica", "", 9)
        pdf.set_text_color(*MUTED)
        pdf.cell(0, 9, "No repetition measurements available.", new_x="LMARGIN", new_y="NEXT")
    else:
        for rep in summary.reps:
            result = "Accepted" if rep.valid else _label_reason(rep.reasons)
            pdf.set_font("Helvetica", "", 8)
            pdf.set_text_color(*INK)
            pdf.cell(16, 8, f"{rep.index:02d}", border="B")
            pdf.set_text_color(*(GREEN if rep.valid else RED))
            pdf.cell(82, 8, result[:48], border="B")
            pdf.set_text_color(*INK)
            pdf.cell(28, 8, f"{round(rep.peak_arm)} deg", border="B")
            pdf.cell(26, 8, f"{round(rep.peak_lean)} deg", border="B")
            pdf.cell(26, 8, f"{round(rep.peak_shrug)}%", border="B", new_x="LMARGIN", new_y="NEXT")

    pdf.ln(6)
    pdf.set_fill_color(255, 248, 229)
    pdf.set_draw_color(242, 220, 162)
    notice_y = pdf.get_y()
    pdf.rect(16, notice_y, 178, 20, style="FD")
    pdf.set_font("Helvetica", "B", 8.5)
    pdf.set_text_color(105, 78, 28)
    pdf.text(21, notice_y + 7, "Please note")
    pdf.set_font("Helvetica", "", 8)
    pdf.text(
        21,
        notice_y + 13,
        (
            "App-based movement estimates only; not a clinical assessment. "
            "Camera video is never saved."
        ),
    )
    return bytes(pdf.output())


def build_progress_pdf(req: ProgressReportRequest, brand_mark_path: str | None = None) -> bytes:
    """Render an account-scoped longitudinal progress A4 PDF report."""
    profile = req.profile
    sorted_entries = sorted(req.entries, key=lambda item: item.session.started_at, reverse=True)
    condition_name = {
        "frozen": "Frozen shoulder",
        "stroke": "Stroke",
        "fracture": "Fracture recovery",
    }.get(profile.condition, "Other")
    side_label = "Left arm" if profile.side == "left" else "Right arm"
    pos_label = "Seated" if profile.seated else "Standing"
    subtitle = f"{condition_name}  -  {side_label}  -  {pos_label}"

    logo = Path(brand_mark_path) if brand_mark_path else None
    pdf = _NeuroAlignPDF("PERSONAL PRACTICE PROGRESS", subtitle, logo)
    pdf.alias_nb_pages()
    pdf.add_page()

    pdf.set_text_color(*INK)
    pdf.set_font("Helvetica", "B", 15)
    pdf.cell(0, 8, "Patient practice summary", new_x="LMARGIN", new_y="NEXT")
    pdf.set_font("Helvetica", "", 9)
    pdf.set_text_color(*MUTED)
    pdf.cell(
        0,
        6,
        (
            f"Starting camera range: {profile.baseline_angle} deg  -  "
            f"Intake pain: {profile.pain_today}/10"
        ),
        new_x="LMARGIN",
        new_y="NEXT",
    )
    pdf.ln(4)

    latest = sorted_entries[:3]
    mean_form = sum(e.session.form_score for e in latest) / len(latest) if latest else None
    mean_pain = sum(e.checkin.pain_after for e in latest) / len(latest) if latest else None
    best_angle = max(
        [profile.baseline_angle, *[e.session.max_pain_free_angle for e in sorted_entries]]
    )
    metrics = [
        ("SAVED SESSIONS", str(len(sorted_entries))),
        ("RECENT FORM AVG.", "-" if mean_form is None else f"{round(mean_form)}%"),
        ("RECENT PAIN AVG.", "-" if mean_pain is None else f"{mean_pain:.1f}/10"),
        ("BEST RECORDED RANGE", f"{best_angle} deg" if best_angle > 0 else "-"),
    ]
    y0 = pdf.get_y()
    card_w = 42.0
    for idx, (label, value) in enumerate(metrics):
        x = 16 + idx * (card_w + 3)
        pdf.set_fill_color(250, 252, 252)
        pdf.set_draw_color(*BORDER)
        pdf.rect(x, y0, card_w, 22, style="FD")
        pdf.set_font("Helvetica", "B", 6.5)
        pdf.set_text_color(*MUTED)
        pdf.text(x + 3, y0 + 6, label)
        pdf.set_font("Helvetica", "B", 14)
        pdf.set_text_color(*INK)
        pdf.text(x + 3, y0 + 16, value)
    pdf.set_y(y0 + 30)

    trend_copy = {
        "improving": "Recent sessions look steadier",
        "declining": "Recent sessions have felt harder",
        "steady": "Recent sessions look similar",
        "insufficient": "More saved sessions and check-ins are needed for a trend",
    }[req.trend]
    pdf.set_font("Helvetica", "B", 11)
    pdf.set_text_color(*INK)
    pdf.cell(0, 7, "Recent pattern", new_x="LMARGIN", new_y="NEXT")
    pdf.set_font("Helvetica", "", 9)
    pdf.set_text_color(*MUTED)
    pdf.cell(0, 6, trend_copy, new_x="LMARGIN", new_y="NEXT")
    pdf.ln(4)

    pdf.set_font("Helvetica", "B", 11)
    pdf.set_text_color(*INK)
    pdf.cell(0, 7, "Recent sessions", new_x="LMARGIN", new_y="NEXT")
    pdf.set_fill_color(*PALE)
    pdf.set_font("Helvetica", "B", 7)
    pdf.set_text_color(54, 85, 83)
    pdf.cell(40, 8, "DATE", fill=True)
    pdf.cell(42, 8, "MOVEMENT", fill=True)
    pdf.cell(32, 8, "CLEAN / BLOCKED", fill=True)
    pdf.cell(20, 8, "FORM", fill=True)
    pdf.cell(22, 8, "ANGLE", fill=True)
    pdf.cell(22, 8, "PAIN / EFF.", fill=True, new_x="LMARGIN", new_y="NEXT")

    for entry in sorted_entries[:12]:
        move = "Front raise" if entry.session.exercise == "front_raise" else "Side raise"
        pdf.set_font("Helvetica", "", 7.5)
        pdf.set_text_color(*INK)
        pdf.cell(40, 8, _format_timestamp(entry.session.started_at)[:10], border="B")
        pdf.cell(42, 8, move, border="B")
        pdf.cell(32, 8, f"{entry.session.true_reps} / {entry.session.blocked_reps}", border="B")
        pdf.cell(20, 8, f"{entry.session.form_score}%", border="B")
        pdf.cell(22, 8, f"{entry.session.max_pain_free_angle} deg", border="B")
        pdf.cell(
            22,
            8,
            f"{entry.checkin.pain_after}/10 - {entry.checkin.difficulty}/4",
            border="B",
            new_x="LMARGIN",
            new_y="NEXT",
        )

    return bytes(pdf.output())
