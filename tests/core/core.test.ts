import { describe, expect, it } from 'vitest';
import type { Calibration, FrameFeatures, Landmark, PoseFrame, RepEvent, Thresholds } from '../../src/types';
import { Calibrator } from '../../src/core/calibration';
import { computeFeatures } from '../../src/core/features';
import { rememberFrameDimensions } from '../../src/core/frameContext';
import { RepTracker } from '../../src/core/stateMachine';
import { PRESETS } from '../../src/core/thresholds';
import { summarizeReps } from '../../src/core/summary';
import { predictRep } from '../../src/ml/classifier';
import { makePatientPlan } from '../../src/ui/patientPlan';
import type { PatientProfile } from '../../src/storage/patient';

function poseFrame(t: number, options: { hideImageHips?: boolean; hideWorldHips?: boolean; shiftX?: number } = {}): PoseFrame {
  const { hideImageHips = false, hideWorldHips = false, shiftX = 0 } = options;
  const image: Landmark[] = Array.from({ length: 33 }, () => ({ x: 0.5, y: 0.5, z: 0, visibility: 0.9 }));
  image[7] = { x: 0.42 + shiftX, y: 0.15, z: 0, visibility: 0.9 };
  image[8] = { x: 0.58 + shiftX, y: 0.15, z: 0, visibility: 0.9 };
  image[11] = { x: 0.4 + shiftX, y: 0.3, z: 0, visibility: 0.9 };
  image[12] = { x: 0.6 + shiftX, y: 0.3, z: 0, visibility: 0.9 };
  image[13] = { x: 0.4 + shiftX, y: 0.45, z: 0, visibility: 0.9 };
  image[14] = { x: 0.6 + shiftX, y: 0.45, z: 0, visibility: 0.9 };
  image[15] = { x: 0.4 + shiftX, y: 0.2, z: 0, visibility: 0.9 };
  image[16] = { x: 0.6 + shiftX, y: 0.2, z: 0, visibility: 0.9 };
  image[23] = { x: 0.45 + shiftX, y: 0.7, z: 0, visibility: hideImageHips ? 0.1 : 0.9 };
  image[24] = { x: 0.55 + shiftX, y: 0.7, z: 0, visibility: hideImageHips ? 0.1 : 0.9 };
  const world: Landmark[] = Array.from({ length: 33 }, () => ({ x: 0, y: 0, z: 0, visibility: 0.9 }));
  world[11] = { x: -0.1, y: 0, z: 0, visibility: 0.9 };
  world[12] = { x: 0.1, y: 0, z: 0, visibility: 0.9 };
  world[13] = { x: -0.1, y: 0.25, z: 0, visibility: 0.9 };
  world[14] = { x: 0.1, y: 0.25, z: 0, visibility: 0.9 };
  world[15] = { x: -0.1, y: -0.5, z: 0, visibility: 0.9 };
  world[16] = { x: 0.1, y: -0.5, z: 0, visibility: 0.9 };
  world[23] = { x: -0.05, y: 0.5, z: 0, visibility: hideWorldHips ? 0.1 : 0.9 };
  world[24] = { x: 0.05, y: 0.5, z: 0, visibility: hideWorldHips ? 0.1 : 0.9 };
  world[7] = { x: -0.08, y: -0.3, z: 0, visibility: 0.9 };
  world[8] = { x: 0.08, y: -0.3, z: 0, visibility: 0.9 };
  const frame = { image, world, t };
  rememberFrameDimensions(frame, 640, 480);
  return frame;
}

const thresholds: Thresholds = {
  leanYellow: 6, leanRed: 10, shrugYellow: 8, shrugRed: 14,
  torsoYellow: 0, torsoRed: 0, targetAngle: 60, resetAngle: 20,
};

function features(t: number, armAngle: number, trunkLean = 0, shrugPct = 0): FrameFeatures {
  return { t, trunkLean, shoulderTilt: 0, shrugPct, torsoRatio: 1, armAngle, visible: true, hipsFallback: false };
}

describe('Calibrator', () => {
  it('completes after three seconds with enough visible upright samples', () => {
    const calibrator = new Calibrator();
    for (const t of [0, 750, 1500, 2250]) {
      expect(calibrator.push(poseFrame(t), 'left').done).toBe(false);
    }
    const result = calibrator.push(poseFrame(3000), 'left');
    expect(result.done).toBe(true);
    expect(result.progress).toBe(1);
    expect(result.cal?.ok).toBe(true);
    expect(result.cal?.side).toBe('left');
  });

  it('requires visible shoulders, hips, active ear, and steady frames before completing', () => {
    const calibrator = new Calibrator();
    expect(calibrator.push(poseFrame(0, { hideImageHips: true }), 'left').done).toBe(false);
    expect(calibrator.push(poseFrame(3000, { hideImageHips: true }), 'left').done).toBe(false);
  });
});

describe('computeFeatures', () => {
  const calibration: Calibration = {
    shoulderWidth: 128, torsoLen: 192, trunkAngle0: 0, shoulderTilt0: 0,
    earShoulder0: 0.75, side: 'left', ok: true,
  };

  it('returns visible neutral features for an upright frame', () => {
    const result = computeFeatures(poseFrame(100), calibration);
    expect(result.visible).toBe(true);
    expect(result.hipsFallback).toBe(false);
    expect(result.trunkLean).toBeCloseTo(0);
    expect(result.shoulderTilt).toBeCloseTo(0);
  });

  it('keeps the frame usable with the documented hidden-hips fallback', () => {
    const result = computeFeatures(poseFrame(200, { hideImageHips: true }), calibration);
    expect(result.visible).toBe(true);
    expect(result.hipsFallback).toBe(true);
    expect(result.armAngle).toBeCloseTo(0);
  });
});

describe('RepTracker', () => {
  it('counts a clean rep when the arm reaches the target and returns to reset', () => {
    const events: RepEvent[] = [];
    const tracker = new RepTracker(thresholds, (event) => events.push(event));
    for (const [t, angle] of [[0, 10], [100, 25], [300, 45], [500, 65], [700, 45], [900, 10]] as const) {
      tracker.update(features(t, angle));
    }
    expect(events).toHaveLength(1);
    expect(events[0].valid).toBe(true);
    expect(events[0].peakArm).toBe(65);
    expect(events[0].reasons).toEqual([]);
  });

  it('blocks a rep when red lean persists through the attempt', () => {
    const events: RepEvent[] = [];
    const tracker = new RepTracker(thresholds, (event) => events.push(event));
    const stream: Array<[number, number, number]> = [
      [0, 10, 0], [100, 25, 0], [200, 35, 12], [400, 45, 12],
      [600, 65, 12], [800, 45, 12], [1000, 10, 12],
    ];
    stream.forEach(([t, angle, lean]) => tracker.update(features(t, angle, lean)));
    expect(events).toHaveLength(1);
    expect(events[0].valid).toBe(false);
    expect(events[0].reasons).toContain('lean');
  });

  it('completes a rep cleanly even for low target angles under 18 degrees', () => {
    const events: RepEvent[] = [];
    const tracker = new RepTracker({ ...thresholds, targetAngle: 10, resetAngle: 4 }, (event) => events.push(event));
    for (const [t, angle] of [[0, 3], [100, 6], [250, 12], [400, 7], [550, 3]] as const) {
      tracker.update(features(t, angle));
    }
    expect(events).toHaveLength(1);
    expect(events[0].valid).toBe(true);
    expect(events[0].peakArm).toBe(12);
  });

  it('blocks a shrugged rep with stroke presets while allowing clean mild effort', () => {
    const events: RepEvent[] = [];
    const tracker = new RepTracker(PRESETS.stroke.side_raise, (event) => events.push(event));
    for (const [t, angle, shrug] of [[0, 10, 0], [100, 30, 14], [300, 62, 14], [500, 45, 14], [700, 12, 14]] as const) {
      tracker.update(features(t, angle, 0, shrug));
    }
    expect(events).toHaveLength(1);
    expect(events[0].valid).toBe(false);
    expect(events[0].reasons).toContain('shrug');
  });

  it('blocks combined mild compensations when lean and shrug occur together', () => {
    const events: RepEvent[] = [];
    const tracker = new RepTracker(PRESETS.stroke.front_raise, (event) => events.push(event));
    for (const [t, angle, lean, shrug] of [[0, 10, 0, 0], [100, 30, 8, 7], [300, 62, 8, 7], [500, 45, 8, 7], [700, 12, 8, 7]] as const) {
      tracker.update(features(t, angle, lean, shrug));
    }
    expect(events).toHaveLength(1);
    expect(events[0].valid).toBe(false);
    expect(events[0].reasons).toContain('lean');
    expect(events[0].reasons).toContain('shrug');
  });

  it('allows single mild yellow movement and skips blocking clean short lifts', () => {
    const events: RepEvent[] = [];
    const tracker = new RepTracker(PRESETS.stroke.front_raise, (event) => events.push(event));
    // Short clean lift to 70% target prompts lift_higher without recording a blocked rep.
    let shortResult;
    for (const [t, angle] of [[0, 10], [100, 28], [250, 42], [400, 28], [550, 12]] as const) {
      shortResult = tracker.update(features(t, angle, 0, 0));
    }
    expect(shortResult?.message).toBe('lift_higher');
    expect(events).toHaveLength(0);

    // Single mild yellow lean (8 deg < 12 deg red) does not block a full rep.
    for (const [t, angle, lean] of [[1000, 10, 0], [1100, 30, 8], [1300, 62, 8], [1500, 45, 8], [1700, 12, 8]] as const) {
      tracker.update(features(t, angle, lean, 0));
    }
    expect(events).toHaveLength(1);
    expect(events[0].valid).toBe(true);
  });
});

describe('summarizeReps and predictRep', () => {
  it('computes derived session metrics accurately', () => {
    const reps: RepEvent[] = [
      { index: 1, t: 1000, valid: true, reasons: [], peakArm: 72.6, peakLean: 2, peakShrug: 1, minTorso: 1, durationMs: 1200, riseSpeed: 50 },
      { index: 2, t: 2500, valid: false, reasons: ['lean'], peakArm: 88, peakLean: 14, peakShrug: 2, minTorso: 0.95, durationMs: 1300, riseSpeed: 55 },
    ];
    expect(summarizeReps(reps)).toEqual({
      trueReps: 1,
      blockedReps: 1,
      formScore: 50,
      maxPainFreeAngle: 73,
    });
  });

  it('returns Random Forest class probabilities summing to 1', () => {
    const sampleRep: RepEvent = {
      index: 1, t: 1000, valid: true, reasons: [],
      peakArm: 80, peakLean: 2, peakShrug: 3, minTorso: 0.98, durationMs: 2200, riseSpeed: 40,
    };
    const prediction = predictRep(sampleRep);
    expect(['clean', 'lean', 'shrug', 'combined']).toContain(prediction.label);
    const total = Object.values(prediction.probs).reduce((sum, p) => sum + p, 0);
    expect(total).toBeCloseTo(1, 5);
  });
});

describe('makePatientPlan', () => {
  const baseProfile: PatientProfile = {
    condition: 'stroke',
    side: 'left',
    painToday: 3,
    reach: 'shoulder',
    seated: true,
    therapistRestriction: false,
    clinicianCleared: false,
    redFlags: false,
    consent: true,
    baselineAngle: 75,
    baselineRecordedAt: 1000,
  };

  it('requests a range assessment when measuredReach is zero on a switched arm', () => {
    const plan = makePatientPlan({
      profile: baseProfile,
      measuredReach: 0,
      mode: 'stroke',
      exercise: 'front_raise',
      history: [],
      checkins: [],
    });
    expect(plan?.status).toBe('assessment');
  });

  it('pauses practice when red flags or severe pain are reported', () => {
    const plan = makePatientPlan({
      profile: { ...baseProfile, painToday: 8 },
      measuredReach: 75,
      mode: 'stroke',
      exercise: 'front_raise',
      history: [],
      checkins: [],
    });
    expect(plan?.status).toBe('paused');
  });
});
