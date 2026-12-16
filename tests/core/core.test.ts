import { describe, expect, it } from 'vitest';
import type { Calibration, FrameFeatures, Landmark, PoseFrame, RepEvent, Thresholds } from '../../src/types';
import { Calibrator } from '../../src/core/calibration';
import { computeFeatures } from '../../src/core/features';
import { rememberFrameDimensions } from '../../src/core/frameContext';
import { RepTracker } from '../../src/core/stateMachine';
import { PRESETS } from '../../src/core/thresholds';
import { summarizeReps } from '../../src/core/summary';
import { predictRep } from '../../src/ml/classifier';
import {
  detectArmSelectionIssue,
  detectRaiseDirectionMismatch,
  isSelectedArmVisible,
  resolveDisplayModelLabel,
  stableReachEstimate,
} from '../../src/core/poseLogic';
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
    const missingHips = calibrator.push(poseFrame(0, { hideImageHips: true }), 'left');
    expect(missingHips.done).toBe(false);
    expect(missingHips.hint).toBe('low_visibility');
    expect(calibrator.push(poseFrame(3000, { hideImageHips: true }), 'left').done).toBe(false);
  });

  it('flags movement hint when posture sways mid-calibration', () => {
    const calibrator = new Calibrator();
    expect(calibrator.push(poseFrame(0), 'left').done).toBe(false);
    const swayed = poseFrame(500);
    swayed.image[11] = { x: 0.52, y: 0.3, z: 0, visibility: 0.9 };
    swayed.image[12] = { x: 0.72, y: 0.3, z: 0, visibility: 0.9 };
    const result = calibrator.push(swayed, 'left');
    expect(result.done).toBe(false);
    expect(result.hint).toBe('moved');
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

  it('keeps frames visible during front raises when the wrist is occluded', () => {
    const occludedWrist = poseFrame(300);
    occludedWrist.image[15] = { ...occludedWrist.image[15], visibility: 0.1 };
    occludedWrist.world[15] = { ...occludedWrist.world[15], visibility: 0.1 };
    const result = computeFeatures(occludedWrist, calibration);
    expect(result.visible).toBe(true);
  });

  it('avoids 360-degree shoulderTilt wraparound in mirrored webcam coordinates and detects yaw-masked shrugs', () => {
    const cal = new Calibrator();
    const webcamNeutral = (t: number) => {
      const frame = poseFrame(t);
      // Real front-facing camera: subject left (11/7/23) has larger x than subject right (12/8/24).
      frame.image[7] = { x: 0.58, y: 0.15, z: 0, visibility: 0.9 };
      frame.image[8] = { x: 0.42, y: 0.15, z: 0, visibility: 0.9 };
      frame.image[11] = { x: 0.6, y: 0.3, z: 0, visibility: 0.9 };
      frame.image[12] = { x: 0.4, y: 0.3, z: 0, visibility: 0.9 };
      frame.image[13] = { x: 0.6, y: 0.45, z: 0, visibility: 0.9 };
      frame.image[14] = { x: 0.4, y: 0.45, z: 0, visibility: 0.9 };
      frame.image[23] = { x: 0.55, y: 0.7, z: 0, visibility: 0.9 };
      frame.image[24] = { x: 0.45, y: 0.7, z: 0, visibility: 0.9 };
      return frame;
    };
    for (const t of [0, 800, 1600, 2400]) cal.push(webcamNeutral(t), 'left');
    const calibrated = cal.push(webcamNeutral(3100), 'left').cal!;

    const shruggedTurned = webcamNeutral(3300);
    // Slight torso turn narrows 2D shoulderWidth while left shoulder hikes toward left ear.
    shruggedTurned.image[11] = { x: 0.57, y: 0.23, z: 0, visibility: 0.9 };
    shruggedTurned.image[12] = { x: 0.43, y: 0.31, z: 0, visibility: 0.9 };
    const result = computeFeatures(shruggedTurned, calibrated);
    expect(Math.abs(result.shoulderTilt)).toBeLessThan(30);
    expect(result.shrugPct).toBeGreaterThan(11);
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

  it('blocks staggered lean and shrug within the same rep and brief 2-frame red peaks', () => {
    const events: RepEvent[] = [];
    const tracker = new RepTracker(PRESETS.stroke.side_raise, (event) => events.push(event));
    // Staggered mild lean followed later in the same rep by mild shrug.
    for (const [t, angle, lean, shrug] of [
      [0, 10, 0, 0],
      [150, 28, 9, 0],
      [350, 62, 2, 8],
      [550, 45, 2, 0],
      [750, 12, 0, 0],
    ] as const) {
      tracker.update(features(t, angle, lean, shrug));
    }
    expect(events).toHaveLength(1);
    expect(events[0].valid).toBe(false);
    expect(events[0].reasons).toEqual(expect.arrayContaining(['lean', 'shrug']));

    // Brief 2-frame red shrug (< 100ms total) still blocks the rep.
    for (const [t, angle, shrug] of [
      [1000, 10, 0],
      [1040, 25, 0],
      [1080, 62, 13],
      [1120, 48, 13],
      [1160, 12, 0],
    ] as const) {
      tracker.update(features(t, angle, 0, shrug));
    }
    expect(events).toHaveLength(2);
    expect(events[1].valid).toBe(false);
    expect(events[1].reasons).toContain('shrug');
  });

  it('updates visual warnings immediately without waiting for the 4-second audio cooldown', () => {
    const tracker = new RepTracker(PRESETS.stroke.side_raise, () => undefined);
    const first = tracker.update(features(1000, 35, 9, 0));
    expect(first.message).toBe('lean_left');
    expect(first.audioCue).toBe('lean_left');

    const second = tracker.update(features(1500, 45, 0, 8));
    expect(second.message).toBe('keep_shoulders_down');
    expect(second.audioCue).toBeUndefined();
  });
});

describe('poseLogic helpers', () => {
  it('computes range assessment reliably at ~6 FPS', () => {
    const samples = [
      { angle: 8, at: 0 },
      { angle: 9, at: 180 },
      { angle: 8, at: 360 },
      { angle: 10, at: 540 },
      { angle: 9, at: 720 },
      { angle: 42, at: 900 },
      { angle: 58, at: 1080 },
      { angle: 61, at: 1260 },
      { angle: 60, at: 1440 },
      { angle: 59, at: 1620 },
    ];
    expect(stableReachEstimate(samples)).toBe(59);
  });

  it('detects both wrong-arm-only and simultaneous both-arms raising without false triggers on wrist occlusion', () => {
    const frame = poseFrame(100);
    // Pointing arm forward with occluded wrist keeps arm visible.
    frame.image[15].visibility = 0.1;
    expect(isSelectedArmVisible(frame, 'left')).toBe(true);

    // Selected right arm resting, left arm raised sideways to ~90 deg.
    frame.world[13] = { x: -0.35, y: 0, z: 0, visibility: 0.9 };
    expect(
      detectArmSelectionIssue({
        frame,
        activeSide: 'right',
        selectedVisible: true,
        selectedArmAngle: 10,
        resetAngle: 18,
        targetAngle: 40,
      }),
    ).toBe('left_for_right');

    // Both arms raised at the same time.
    frame.world[14] = { x: 0.35, y: 0, z: 0, visibility: 0.9 };
    expect(
      detectArmSelectionIssue({
        frame,
        activeSide: 'right',
        selectedVisible: true,
        selectedArmAngle: 75,
        resetAngle: 18,
        targetAngle: 40,
      }),
    ).toBe('both_for_right');
  });

  it('distinguishes front raises from side raises and reconciles UI model labels', () => {
    const frontFrame = poseFrame(100);
    frontFrame.world[13] = { x: -0.1, y: 0, z: -0.28, visibility: 0.9 };
    expect(detectRaiseDirectionMismatch(frontFrame, 'left', 'front_raise')).toBe(false);
    expect(detectRaiseDirectionMismatch(frontFrame, 'left', 'side_raise')).toBe(true);

    const blockedShrug: RepEvent = {
      index: 1, t: 1000, valid: false, reasons: ['shrug'],
      peakArm: 45, peakLean: 2, peakShrug: 12, minTorso: 0.99, durationMs: 1400, riseSpeed: 32,
    };
    expect(resolveDisplayModelLabel(blockedShrug, 'clean', PRESETS.stroke.side_raise)).toBe('shrug');

    const cleanLowRom: RepEvent = {
      index: 2, t: 2500, valid: true, reasons: [],
      peakArm: 42, peakLean: 6, peakShrug: 2, minTorso: 0.99, durationMs: 1400, riseSpeed: 30,
    };
    expect(resolveDisplayModelLabel(cleanLowRom, 'combined', PRESETS.stroke.side_raise)).toBe('clean');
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
