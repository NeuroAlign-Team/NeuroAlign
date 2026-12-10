import type { Exercise, Mode, SessionSummary } from "@/types";
import type { PatientProfile, PatientReach, SessionCheckin } from "@/storage/patient";

export type PlanAdjustment = "initial" | "progress" | "hold" | "reduce" | "posture" | "pain";

export interface PatientPlan {
  status: "ready" | "assessment" | "paused";
  level: 1 | 2 | 3 | 4;
  exercises: Exercise[];
  maxReach: number;
  targetAngle: number;
  reps: number;
  sets: number;
  restSeconds: number;
  adjustment: PlanAdjustment;
}

const reachCaps: Record<PatientReach, number> = { none: 0, waist: 45, chest: 75, shoulder: 100, above: 135 };

function roundDownToFive(value: number): number {
  return Math.floor(value / 5) * 5;
}

/** Draft, transparent training rules. They are not clinically validated prescriptions. */
export function makePatientPlan(input: {
  profile: PatientProfile | null;
  measuredReach: number;
  mode: Mode;
  exercise: Exercise;
  history: SessionSummary[];
  checkins: SessionCheckin[];
}): PatientPlan | null {
  const { profile } = input;
  if (!profile) return null;

  const reportedCap = reachCaps[profile.reach];
  const checked = input.history
    .filter((session) => session.mode === input.mode && session.exercise === input.exercise)
    .map((session) => ({
      session,
      checkin: input.checkins.find((item) => item.sessionId === session.id && item.side === profile.side && item.seated === profile.seated),
    }))
    .filter((item): item is { session: SessionSummary; checkin: SessionCheckin } => Boolean(item.checkin))
    .sort((a, b) => b.session.startedAt - a.session.startedAt)
    .slice(0, 3);
  // Safety and condition pauses take precedence over reach measurement.
  if (reportedCap <= 0 || profile.redFlags || profile.therapistRestriction || profile.painToday >= 7 || (profile.condition !== "stroke" && profile.condition !== "frozen")) {
    return { status: "paused", level: 1, exercises: ["front_raise"], maxReach: 0, targetAngle: 0, reps: 0, sets: 0, restSeconds: 0, adjustment: profile.painToday >= 7 ? "pain" : "hold" };
  }
  // If the selected arm has not been measured yet (initial visit or switched side), prompt a range check.
  if (input.measuredReach <= 0) {
    return { status: "assessment", level: 1, exercises: ["front_raise"], maxReach: 0, targetAngle: 0, reps: 0, sets: 0, restSeconds: 0, adjustment: "initial" };
  }
  // Use the fresh camera assessment so a lower reach can reduce the plan immediately.
  const maxReach = Math.max(0, Math.min(reportedCap, input.measuredReach));

  const level: PatientPlan["level"] = maxReach < 45 ? 1 : maxReach < 90 ? 2 : maxReach <= 120 ? 3 : 4;
  // Only movements supported by the current pose and rep-counting pipeline are prescribed.
  const exercises: Exercise[] = level === 1 ? ["front_raise"] : ["front_raise", "side_raise"];
  let reps = level === 1 ? 5 : level === 2 ? 8 : 10;
  let sets = level === 4 ? 3 : 2;
  let targetAngle = Math.min(maxReach, roundDownToFive(maxReach * (level === 1 ? 0.7 : 0.75)));
  let adjustment: PlanAdjustment = "initial";

  if (profile.painToday >= 4) {
    targetAngle = Math.min(targetAngle, roundDownToFive(targetAngle * 0.8));
    reps = Math.max(3, reps - 2);
    sets = 1;
    adjustment = "pain";
  }

  const mostRecentCheckin = checked[0]?.checkin;
  if (mostRecentCheckin?.painAfter >= 7) {
    return { status: "paused", level, exercises, maxReach, targetAngle: 0, reps: 0, sets: 0, restSeconds: 0, adjustment: "pain" };
  }
  if (mostRecentCheckin && (mostRecentCheckin.painAfter >= 4 || mostRecentCheckin.difficulty >= 4)) {
    targetAngle = Math.min(targetAngle, roundDownToFive(targetAngle * 0.8));
    reps = Math.max(3, reps - 2);
    sets = 1;
    adjustment = "pain";
  }

  if (checked.length === 3) {
    const first = checked[2];
    const recent = checked[0];
    const painRising = recent.checkin.painAfter >= first.checkin.painAfter + 1;
    const formFalling = recent.session.formScore <= first.session.formScore - 10;
    const reachFalling = recent.session.maxPainFreeAngle <= first.session.maxPainFreeAngle - 15;
    const cleanTrend = checked.every(({ session, checkin }) => session.formScore >= 80 && checkin.painAfter < 4 && checkin.difficulty <= 2);
    const postureBlocks = checked.some(({ session }) => {
      const leanOrShrug = session.reps.filter((rep) => rep.reasons.includes("lean") || rep.reasons.includes("shrug")).length;
      return session.reps.length > 0 && leanOrShrug / session.reps.length >= 0.4;
    });

    if (painRising || formFalling || reachFalling) {
      targetAngle = Math.min(targetAngle, roundDownToFive(Math.max(15, targetAngle - 5)));
      reps = Math.max(3, reps - 1);
      sets = Math.max(1, sets - 1);
      adjustment = "reduce";
    } else if (cleanTrend && adjustment !== "pain") {
      targetAngle = Math.min(maxReach, targetAngle + 5);
      if (reps < 12) reps += 1;
      else sets = Math.min(3, sets + 1);
      adjustment = "progress";
    } else if (postureBlocks) {
      adjustment = "posture";
    } else if (adjustment !== "pain") {
      adjustment = "hold";
    }
  }

  // Low-range patients need a reachable target; never force a 15° minimum when
  // today's measured comfortable range is smaller than that.
  const minimumTarget = Math.min(5, maxReach);
  const safeTargetAngle = Math.min(maxReach, Math.max(minimumTarget, targetAngle));
  return { status: "ready", level, exercises, maxReach, targetAngle: safeTargetAngle, reps, sets, restSeconds: 45, adjustment };
}
