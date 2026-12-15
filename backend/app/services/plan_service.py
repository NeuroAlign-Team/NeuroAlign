"""Adaptive practice plan engine matching src/ui/patientPlan.ts."""

from __future__ import annotations

import math

from app.schemas.common import Exercise, Mode, PatientReach, PlanAdjustment
from app.schemas.patient import (
    AdaptivePlanResponse,
    PatientProfilePayload,
    SessionCheckinResponse,
)
from app.schemas.session import SessionSummaryPayload

REACH_CAPS: dict[PatientReach, int] = {
    "none": 0,
    "waist": 45,
    "chest": 75,
    "shoulder": 100,
    "above": 135,
}


def _round_down_to_five(value: float) -> int:
    return int(math.floor(value / 5.0) * 5)


def make_patient_plan(
    profile: PatientProfilePayload | None,
    measured_reach: int,
    mode: Mode,
    exercise: Exercise,
    history: list[SessionSummaryPayload],
    checkins: list[SessionCheckinResponse],
) -> AdaptivePlanResponse | None:
    """Compute a personalized training plan from intake, range check, and recent sessions."""
    if profile is None:
        return None

    reported_cap = REACH_CAPS[profile.reach]
    checkin_by_session = {
        c.session_id: c
        for c in checkins
        if c.side == profile.side and c.seated == profile.seated
    }
    checked = [
        (s, checkin_by_session[s.id])
        for s in sorted(history, key=lambda item: item.started_at, reverse=True)
        if s.mode == mode and s.exercise == exercise and s.id in checkin_by_session
    ][:3]

    if (
        reported_cap <= 0
        or profile.red_flags
        or profile.therapist_restriction
        or profile.pain_today >= 7
        or profile.condition not in ("stroke", "frozen")
    ):
        return AdaptivePlanResponse(
            status="paused",
            level=1,
            exercises=["front_raise"],
            max_reach=0,
            target_angle=0,
            reps=0,
            sets=0,
            rest_seconds=0,
            adjustment="pain" if profile.pain_today >= 7 else "hold",
        )

    if measured_reach <= 0:
        return AdaptivePlanResponse(
            status="assessment",
            level=1,
            exercises=["front_raise"],
            max_reach=0,
            target_angle=0,
            reps=0,
            sets=0,
            rest_seconds=0,
            adjustment="initial",
        )

    max_reach = max(0, min(reported_cap, measured_reach))
    level = 1 if max_reach < 45 else 2 if max_reach < 90 else 3 if max_reach <= 120 else 4
    exercises: list[Exercise] = ["front_raise"] if level == 1 else ["front_raise", "side_raise"]
    reps = 5 if level == 1 else 8 if level == 2 else 10
    sets = 3 if level == 4 else 2
    target_angle = min(max_reach, _round_down_to_five(max_reach * (0.7 if level == 1 else 0.75)))
    adjustment: PlanAdjustment = "initial"

    if profile.pain_today >= 4:
        target_angle = min(target_angle, _round_down_to_five(target_angle * 0.8))
        reps = max(3, reps - 2)
        sets = 1
        adjustment = "pain"

    if checked:
        most_recent_checkin = checked[0][1]
        if most_recent_checkin.pain_after >= 7:
            return AdaptivePlanResponse(
                status="paused",
                level=level,
                exercises=exercises,
                max_reach=max_reach,
                target_angle=0,
                reps=0,
                sets=0,
                rest_seconds=0,
                adjustment="pain",
            )
        if most_recent_checkin.pain_after >= 4 or most_recent_checkin.difficulty >= 4:
            target_angle = min(target_angle, _round_down_to_five(target_angle * 0.8))
            reps = max(3, reps - 2)
            sets = 1
            adjustment = "pain"

    if len(checked) == 3:
        first_session, first_checkin = checked[2]
        recent_session, recent_checkin = checked[0]
        pain_rising = recent_checkin.pain_after >= first_checkin.pain_after + 1
        form_falling = recent_session.form_score <= first_session.form_score - 10
        reach_falling = recent_session.max_pain_free_angle <= first_session.max_pain_free_angle - 15
        clean_trend = all(
            sess.form_score >= 80 and chk.pain_after < 4 and chk.difficulty <= 2
            for sess, chk in checked
        )
        posture_blocks = any(
            len(sess.reps) > 0
            and sum(1 for r in sess.reps if "lean" in r.reasons or "shrug" in r.reasons)
            / len(sess.reps)
            >= 0.4
            for sess, _ in checked
        )

        if pain_rising or form_falling or reach_falling:
            target_angle = min(target_angle, _round_down_to_five(max(15, target_angle - 5)))
            reps = max(3, reps - 1)
            sets = max(1, sets - 1)
            adjustment = "reduce"
        elif clean_trend and adjustment != "pain":
            target_angle = min(max_reach, target_angle + 5)
            if reps < 12:
                reps += 1
            else:
                sets = min(3, sets + 1)
            adjustment = "progress"
        elif posture_blocks:
            adjustment = "posture"
        elif adjustment != "pain":
            adjustment = "hold"

    minimum_target = min(5, max_reach)
    safe_target_angle = min(max_reach, max(minimum_target, target_angle))
    return AdaptivePlanResponse(
        status="ready",
        level=level,
        exercises=exercises,
        max_reach=max_reach,
        target_angle=safe_target_angle,
        reps=reps,
        sets=sets,
        rest_seconds=45,
        adjustment=adjustment,
    )
