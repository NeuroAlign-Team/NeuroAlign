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
  yellowReasons: Set<Reason>;
  redReasons: Set<Reason>;
  redFramesByReason: Partial<Record<Reason, number>>;
}

const CUE_INTERVAL_MS = 4_000;
const SAME_CUE_INTERVAL_MS = 8_000;
const RED_CONFIRM_MS = 100;
const RED_CLEAR_MS = 300;
const MIN_RED_FRAMES_TO_BLOCK = 2;
const LOWERING_MARGIN_DEGREES = 10;
const MIN_BLOCKED_FRACTION = 0.6;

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

    const { yellowReasons, redReasons } = this.getReasons(f);
    // Escalate both simultaneous and staggered multi-compensation attempts (e.g. lean + shrug) to red.
    const attemptYellow = this.attempt
      ? new Set([...this.attempt.yellowReasons, ...yellowReasons])
      : new Set(yellowReasons);
    const combinedRed = attemptYellow.size >= 2
      ? [...new Set([...redReasons, ...attemptYellow])]
      : redReasons;
    this.updateLight(f.t, yellowReasons, combinedRed);

    if (this.attempt) {
      this.updateAttempt(f);
      this.recordAttemptReasons(yellowReasons, combinedRed);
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
        this.beginAttempt(f, yellowReasons, combinedRed);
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
    const warningCue = this.warningCue(f, yellowReasons, combinedRed);
    const visualMessage = repCue ?? warningCue;
    const audioCue = this.scheduleCue(visualMessage, f.t);
    return {
      light: this.light,
      phase: this.phase,
      ...(visualMessage ? { message: visualMessage } : {}),
      ...(audioCue ? { audioCue } : {}),
    };
  }

  private getReasons(f: FrameFeatures): { yellowReasons: Reason[]; redReasons: Reason[] } {
    const yellowReasons: Reason[] = [];
    const redReasons: Reason[] = [];
    const lean = Math.abs(f.trunkLean);

    if (lean >= this.th.leanYellow) yellowReasons.push('lean');
    if (lean >= this.th.leanRed) redReasons.push('lean');
    if (f.shrugPct >= this.th.shrugYellow) yellowReasons.push('shrug');
    if (f.shrugPct >= this.th.shrugRed) redReasons.push('shrug');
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

  private beginAttempt(f: FrameFeatures, yellowReasons: Reason[], combinedRed: Reason[]): void {
    this.phase = 'LIFTING';
    this.attempt = {
      startedAt: f.t,
      peakArm: f.armAngle,
      peakAt: f.t,
      peakLean: Math.abs(f.trunkLean),
      peakShrug: Math.max(0, f.shrugPct),
      minTorso: f.torsoRatio,
      reachedTarget: f.armAngle >= this.th.targetAngle,
      yellowReasons: new Set(),
      redReasons: new Set(this.latchedRedReasons),
      redFramesByReason: {},
    };
    this.recordAttemptReasons(yellowReasons, combinedRed);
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

  private recordAttemptReasons(yellowReasons: Reason[], combinedRed: Reason[]): void {
    const attempt = this.attempt;
    if (!attempt) return;
    includesReason(attempt.yellowReasons, yellowReasons);
    for (const reason of combinedRed) {
      const nextCount = (attempt.redFramesByReason[reason] ?? 0) + 1;
      attempt.redFramesByReason[reason] = nextCount;
      // Block after repeated red frames even if < RED_CONFIRM_MS at lower webcam frame rates.
      if (nextCount >= MIN_RED_FRAMES_TO_BLOCK) {
        attempt.redReasons.add(reason);
      }
    }
    if (this.redActive || this.redClearAt !== undefined) {
      includesReason(attempt.redReasons, this.latchedRedReasons);
    }
    if (attempt.yellowReasons.size >= 2) {
      includesReason(attempt.redReasons, attempt.yellowReasons);
    }
  }

  private finishAttempt(f: FrameFeatures): MessageKey | undefined {
    const attempt = this.attempt;
    this.attempt = undefined;
    this.phase = 'IDLE';
    if (!attempt || attempt.peakArm < this.th.targetAngle * MIN_BLOCKED_FRACTION) return undefined;

    // Clean incomplete lifts prompt "lift_higher" instead of penalizing Blocked reps.
    if (!attempt.reachedTarget && attempt.redReasons.size === 0) {
      return 'lift_higher';
    }

    const valid = attempt.reachedTarget && attempt.redReasons.size === 0;
    const durationMs = Math.max(0, f.t - attempt.startedAt);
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
    const reasons = activeReasons.size > 0
      ? activeReasons
      : (this.redActive || this.redClearAt !== undefined ? this.latchedRedReasons : activeReasons);
    if (reasons.has('lean')) {
      // For a front-facing user, positive unmirrored x displacement is the user's left.
      return f.trunkLean >= 0 ? 'lean_left' : 'lean_right';
    }
    if (reasons.has('shrug')) return 'keep_shoulders_down';
    if (reasons.has('forward')) return 'straighten_back';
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
