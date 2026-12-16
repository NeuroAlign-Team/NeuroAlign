import type { FrameFeatures, Light, MessageKey, Reason, RepEvent, Thresholds } from '../types';

type Phase = 'IDLE' | 'LIFTING' | 'AT_TOP' | 'LOWERING';

interface Attempt {
  startedAt: number;
  peakArm: number;
  peakAt: number;
  peakLean: number;
  peakShrug: number;
  minTorso: number;
  reachedTarget: boolean;
  redReasons: Set<Reason>;
  redFramesByReason: Partial<Record<Reason, number>>;
  redStartedAtByReason: Partial<Record<Reason, number>>;
}

const CUE_INTERVAL_MS = 4_000;
const SAME_CUE_INTERVAL_MS = 8_000;
const RED_CONFIRM_MS = 280;
const RED_CLEAR_MS = 300;
const MIN_RED_FRAMES_TO_BLOCK = 4;
const LOWERING_MARGIN_DEGREES = 10;
const MIN_BLOCKED_FRACTION = 0.6;

function shoulderCheckAngle(th: Thresholds): number {
  const range = Math.max(0, th.targetAngle - th.resetAngle);
  // Ignore shoulder-to-ear landmark noise near rest and during the first part of a lift.
  // Lower targets still get a modest absolute gate so adapted ranges remain usable.
  return Math.max(th.resetAngle + Math.max(12, range * 0.25), Math.min(40, th.targetAngle * 0.65));
}

function includesReason(set: Set<Reason>, reasons: Iterable<Reason>): void {
  for (const reason of reasons) set.add(reason);
}

export class RepTracker {
  private readonly th: Thresholds;
  private readonly onRep: (r: RepEvent) => void;
  private phase: Phase = 'IDLE';
  private previousArm: number | undefined;
  private attempt: Attempt | undefined;
  private repIndex = 0;
  private light: Light = 'green';
  private redStartedAt: number | undefined;
  private redClearAt: number | undefined;
  private redActive = false;
  private readonly latchedRedReasons = new Set<Reason>();
  private lastCueAt = Number.NEGATIVE_INFINITY;
  private readonly lastCueByKey = new Map<MessageKey, number>();

  constructor(th: Thresholds, onRep: (r: RepEvent) => void) {
    this.th = th;
    this.onRep = onRep;
  }

  update(f: FrameFeatures): { light: Light; phase: string; message?: MessageKey; audioCue?: MessageKey } {
    if (!f.visible) {
      this.redStartedAt = undefined;
      this.redClearAt = undefined;
      this.light = this.redActive ? 'red' : 'yellow';
      const audioCue = this.scheduleCue('move_into_view', f.t);
      return {
        light: this.light,
        phase: this.phase,
        message: 'move_into_view',
        ...(audioCue ? { audioCue } : {}),
      };
    }

    const armIsMoving = this.phase !== 'IDLE' || (
      this.previousArm !== undefined &&
      this.previousArm <= this.th.resetAngle &&
      f.armAngle > this.th.resetAngle &&
      f.armAngle > this.previousArm
    );
    const { yellowReasons, redReasons } = this.getReasons(f, armIsMoving);
    // Mild/yellow posture variation is coaching only; block only a sustained red-level issue.
    const confirmedRedReasons = redReasons;
    this.updateLight(f.t, yellowReasons, confirmedRedReasons);

    const attempt = this.attempt;
    if (attempt) {
      this.updateAttempt(f);
      this.recordAttemptReasons(f.t, confirmedRedReasons);
    }

    let repCue: MessageKey | undefined;
    const previousArm = this.previousArm;
    const rising = previousArm !== undefined && f.armAngle > previousArm;
    const loweringMargin = this.th.targetAngle > this.th.resetAngle
      ? Math.min(LOWERING_MARGIN_DEGREES, Math.max(1.5, (this.th.targetAngle - this.th.resetAngle) * 0.4))
      : Math.max(1, this.th.targetAngle * 0.2);
    const loweringThreshold = this.th.targetAngle > this.th.resetAngle
      ? Math.max(this.th.resetAngle + 0.5, this.th.targetAngle - loweringMargin)
      : Math.max(0, this.th.targetAngle - loweringMargin);

    if (this.phase === 'IDLE') {
      const crossedReset = previousArm !== undefined && previousArm <= this.th.resetAngle && f.armAngle > this.th.resetAngle;
      if (crossedReset && rising) {
        this.beginAttempt(f, confirmedRedReasons);
      }
    } else if (this.phase === 'LIFTING') {
      if (f.armAngle >= this.th.targetAngle) {
        if (this.attempt) this.attempt.reachedTarget = true;
        this.phase = 'AT_TOP';
      } else if (this.attempt && this.attempt.peakArm - f.armAngle >= loweringMargin) {
        this.phase = 'LOWERING';
      }
    } else if (this.phase === 'AT_TOP' && f.armAngle <= loweringThreshold) {
      this.phase = 'LOWERING';
    }

    if (this.phase === 'LOWERING' && f.armAngle <= this.th.resetAngle) {
      repCue = this.finishAttempt(f);
    }

    this.previousArm = f.armAngle;
    const warningCue = this.warningCue(f, yellowReasons, confirmedRedReasons);
    const visualMessage = repCue ?? warningCue;
    const audioCue = this.scheduleCue(visualMessage, f.t);
    return {
      light: this.light,
      phase: this.phase,
      ...(visualMessage ? { message: visualMessage } : {}),
      ...(audioCue ? { audioCue } : {}),
    };
  }

  private getReasons(f: FrameFeatures, armIsMoving: boolean): { yellowReasons: Reason[]; redReasons: Reason[] } {
    const yellowReasons: Reason[] = [];
    const redReasons: Reason[] = [];
    const lean = Math.abs(f.trunkLean);

    if (lean >= this.th.leanYellow) yellowReasons.push('lean');
    if (lean >= this.th.leanRed) redReasons.push('lean');
    // Shoulder-to-ear estimates are noisy at rest and during normal standing. Evaluate them only during a lift.
    if (armIsMoving && f.armAngle >= shoulderCheckAngle(this.th)) {
      if (f.shrugPct >= this.th.shrugYellow) yellowReasons.push('shrug');
      if (f.shrugPct >= this.th.shrugRed) redReasons.push('shrug');
    }
    if (this.th.torsoYellow > 0 && f.torsoRatio <= this.th.torsoYellow) yellowReasons.push('forward');
    if (this.th.torsoRed > 0 && f.torsoRatio <= this.th.torsoRed) redReasons.push('forward');

    return { yellowReasons, redReasons };
  }

  private updateLight(t: number, yellowReasons: Reason[], redReasons: Reason[]): void {
    if (redReasons.length > 0) {
      this.redStartedAt ??= t;
      this.redClearAt = undefined;
      if (this.redActive) includesReason(this.latchedRedReasons, redReasons);
      if (!this.redActive && t - this.redStartedAt >= RED_CONFIRM_MS) {
        this.redActive = true;
        includesReason(this.latchedRedReasons, redReasons);
      }
      this.light = this.redActive ? 'red' : 'yellow';
      return;
    }

    this.redStartedAt = undefined;
    if (this.redActive) {
      this.redClearAt ??= t;
      if (t - this.redClearAt < RED_CLEAR_MS) {
        this.light = 'red';
        return;
      }
      this.redActive = false;
      this.redClearAt = undefined;
      this.latchedRedReasons.clear();
    }

    this.light = yellowReasons.length > 0 ? 'yellow' : 'green';
  }

  private beginAttempt(f: FrameFeatures, confirmedRedReasons: Reason[]): void {
    this.phase = 'LIFTING';
    this.attempt = {
      startedAt: f.t,
      peakArm: f.armAngle,
      peakAt: f.t,
      peakLean: Math.abs(f.trunkLean),
      peakShrug: Math.max(0, f.shrugPct),
      minTorso: f.torsoRatio,
      reachedTarget: f.armAngle >= this.th.targetAngle,
      redReasons: new Set(),
      redFramesByReason: {},
      redStartedAtByReason: {},
    };
    this.recordAttemptReasons(f.t, confirmedRedReasons);
  }

  private updateAttempt(f: FrameFeatures): void {
    const attempt = this.attempt;
    if (!attempt) return;
    if (f.armAngle > attempt.peakArm) {
      attempt.peakArm = f.armAngle;
      attempt.peakAt = f.t;
    }
    attempt.peakLean = Math.max(attempt.peakLean, Math.abs(f.trunkLean));
    attempt.peakShrug = Math.max(attempt.peakShrug, f.shrugPct);
    attempt.minTorso = Math.min(attempt.minTorso, f.torsoRatio);
  }

  private recordAttemptReasons(t: number, confirmedRedReasons: Reason[]): void {
    const attempt = this.attempt;
    if (!attempt) return;
    for (const reason of ['lean', 'shrug', 'forward'] as const) {
      if (!confirmedRedReasons.includes(reason)) {
        delete attempt.redStartedAtByReason[reason];
        delete attempt.redFramesByReason[reason];
        continue;
      }
      const startedAt = attempt.redStartedAtByReason[reason] ?? t;
      attempt.redStartedAtByReason[reason] = startedAt;
      const nextCount = (attempt.redFramesByReason[reason] ?? 0) + 1;
      attempt.redFramesByReason[reason] = nextCount;
      // Require consecutive frames spanning RED_CONFIRM_MS so brief 30fps noise never silently blocks a rep.
      if (nextCount >= MIN_RED_FRAMES_TO_BLOCK && t - startedAt >= RED_CONFIRM_MS) {
        attempt.redReasons.add(reason);
      }
    }
  }

  private finishAttempt(f: FrameFeatures): MessageKey | undefined {
    const attempt = this.attempt;
    this.attempt = undefined;
    this.phase = 'IDLE';
    if (!attempt) return undefined;
    const durationMs = Math.max(0, f.t - attempt.startedAt);
    const range = Math.max(0, this.th.targetAngle - this.th.resetAngle);
    const requiredPeak = Math.max(
      this.th.targetAngle * MIN_BLOCKED_FRACTION,
      this.th.resetAngle + Math.min(8, range * 0.5),
    );
    if (attempt.peakArm < requiredPeak || (!attempt.reachedTarget && durationMs < 300)) return undefined;

    // Clean incomplete lifts prompt "lift_higher" instead of penalizing Blocked reps.
    if (!attempt.reachedTarget && attempt.redReasons.size === 0) {
      return 'lift_higher';
    }

    const valid = attempt.reachedTarget && attempt.redReasons.size === 0;
    const riseSeconds = Math.max(0.001, (attempt.peakAt - attempt.startedAt) / 1000);
    const event: RepEvent = {
      index: ++this.repIndex,
      t: f.t,
      valid,
      reasons: [...attempt.redReasons],
      peakArm: attempt.peakArm,
      peakLean: attempt.peakLean,
      peakShrug: attempt.peakShrug,
      minTorso: attempt.minTorso,
      durationMs,
      riseSpeed: attempt.peakArm / riseSeconds,
    };
    this.onRep(event);
    return valid ? 'rep_counted' : 'rep_blocked';
  }

  private warningCue(f: FrameFeatures, yellowReasons: Reason[], redReasons: Reason[]): MessageKey | undefined {
    const activeReasons = new Set(redReasons.length ? redReasons : yellowReasons);
    // Feedback must describe what is happening now. Carrying a red reason into later
    // frames made an ordinary resting posture keep showing the previous shoulder cue.
    if (activeReasons.has('lean')) {
      // For a front-facing user, positive unmirrored x displacement is the user's left.
      return f.trunkLean >= 0 ? 'lean_left' : 'lean_right';
    }
    if (activeReasons.has('shrug')) return 'keep_shoulders_down';
    if (activeReasons.has('forward')) return 'straighten_back';
    return undefined;
  }

  private scheduleCue(key: MessageKey | undefined, t: number): MessageKey | undefined {
    if (!key || !Number.isFinite(t) || t - this.lastCueAt < CUE_INTERVAL_MS) return undefined;
    const lastSame = this.lastCueByKey.get(key);
    if (lastSame !== undefined && t - lastSame < SAME_CUE_INTERVAL_MS) return undefined;
    this.lastCueAt = t;
    this.lastCueByKey.set(key, t);
    return key;
  }
}
