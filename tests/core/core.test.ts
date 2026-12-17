import { describe, expect, it } from 'vitest';
import type { Calibration, FrameFeatures, Landmark, PoseFrame, RepEvent, Thresholds } from '../../src/types';
import { Calibrator } from '../../src/core/calibration';
import { computeFeatures, resetFeatureSmoothing } from '../../src/core/features';
import { getCalibrationMeta, rememberFrameDimensions } from '../../src/core/frameContext';
import { selectPrimaryPoseIndex } from '../../src/core/pose';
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

  it('discards stale samples after >1s visibility gap and stores restingArmAngle0', () => {
    const calibrator = new Calibrator();
    expect(calibrator.push(poseFrame(0), 'left').done).toBe(false);
    // 25s gap before returning into view resets calibration start instead of completing immediately.
    expect(calibrator.push(poseFrame(25_000), 'left').done).toBe(false);
    for (const t of [25_800, 26_600, 27_400]) {
      expect(calibrator.push(poseFrame(t), 'left').done).toBe(false);
    }
    const done = calibrator.push(poseFrame(28_200), 'left');
    expect(done.done).toBe(true);
    expect(getCalibrationMeta(done.cal!)?.restingArmAngle0).toBeCloseTo(0, 1);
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

    // Normal scapular elevation during an arm raise (~4 deg tilt, ~5% gap change) stays below yellow.
    const normalLift = webcamNeutral(3200);
    normalLift.image[11] = { x: 0.6, y: 0.292, z: 0, visibility: 0.9 };
    const normalResult = computeFeatures(normalLift, calibrated);
    expect(normalResult.shrugPct).toBeLessThan(13);

    // Stepping back after calibrating closer/leaning keeps shrugPct invariant (does not trigger false shrug).
    const steppedBack = webcamNeutral(3250);
    steppedBack.image[7] = { x: 0.55, y: 0.225, z: 0, visibility: 0.9 };
    steppedBack.image[8] = { x: 0.45, y: 0.225, z: 0, visibility: 0.9 };
    steppedBack.image[11] = { x: 0.56, y: 0.32, z: 0, visibility: 0.9 };
    steppedBack.image[12] = { x: 0.44, y: 0.32, z: 0, visibility: 0.9 };
    steppedBack.image[23] = { x: 0.53, y: 0.72, z: 0, visibility: 0.9 };
    steppedBack.image[24] = { x: 0.47, y: 0.72, z: 0, visibility: 0.9 };
    const steppedResult = computeFeatures(steppedBack, calibrated);
    expect(steppedResult.shrugPct).toBeLessThan(10);

    const makeShruggedTurned = (t: number) => {
      const frame = webcamNeutral(t);
      // Slight torso turn narrows 2D shoulderWidth while left shoulder hikes toward left ear.
      frame.image[11] = { x: 0.57, y: 0.23, z: 0, visibility: 0.9 };
      frame.image[12] = { x: 0.43, y: 0.31, z: 0, visibility: 0.9 };
      return frame;
    };
    const firstShrug = computeFeatures(makeShruggedTurned(3400), calibrated);
    const secondShrug = computeFeatures(makeShruggedTurned(3440), calibrated);
    expect(Math.abs(secondShrug.shoulderTilt)).toBeLessThan(30);
    expect(firstShrug.shrugPct).toBeGreaterThan(13);
    expect(secondShrug.shrugPct).toBeGreaterThan(20);
  });

  it('avoids false shrug, lean, and torso alerts in side profile during front arm raises', () => {
    const cal = new Calibrator();
    const frontNeutral = (t: number) => {
      const frame = poseFrame(t);
      frame.image[7] = { x: 0.58, y: 0.15, z: 0, visibility: 0.9 };
      frame.image[8] = { x: 0.42, y: 0.15, z: 0, visibility: 0.9 };
      frame.image[11] = { x: 0.6, y: 0.3, z: 0, visibility: 0.9 };
      frame.image[12] = { x: 0.4, y: 0.3, z: 0, visibility: 0.9 };
      frame.image[23] = { x: 0.55, y: 0.7, z: 0, visibility: 0.9 };
      frame.image[24] = { x: 0.45, y: 0.7, z: 0, visibility: 0.9 };
      return frame;
    };
    for (const t of [0, 800, 1600, 2400]) cal.push(frontNeutral(t), 'right');
    const calibrated = cal.push(frontNeutral(3100), 'right').cal!;

    // Turn into side profile (dxShoulders = 0.02 * 640 = 12.8px < 0.25 * 192px) with mild 10-deg forward pitch.
    let sideResult = computeFeatures(frontNeutral(3200), calibrated);
    for (const t of [3250, 3300, 3350]) {
      const sideFrame = frontNeutral(t);
      sideFrame.image[7] = { x: 0.505, y: 0.15, z: 0, visibility: 0.9 };
      sideFrame.image[8] = { x: 0.495, y: 0.15, z: 0, visibility: 0.9 };
      sideFrame.image[11] = { x: 0.51, y: 0.295, z: 0, visibility: 0.9 };
      sideFrame.image[12] = { x: 0.49, y: 0.305, z: 0, visibility: 0.9 };
      sideFrame.image[23] = { x: 0.51, y: 0.7, z: 0, visibility: 0.9 };
      sideFrame.image[24] = { x: 0.49, y: 0.7, z: 0, visibility: 0.9 };
      sideFrame.world[11] = { x: -0.04, y: 0, z: -0.04, visibility: 0.9 };
      sideFrame.world[12] = { x: 0.04, y: 0, z: -0.04, visibility: 0.9 };
      sideFrame.world[23] = { x: -0.02, y: 0.5, z: 0.048, visibility: 0.9 };
      sideFrame.world[24] = { x: 0.02, y: 0.5, z: 0.048, visibility: 0.9 };
      sideResult = computeFeatures(sideFrame, calibrated);
    }
    // Side profile: 2D hip landmarks sliding downward on loose clothes (+35% torsoLen) must NOT cause false shrug,
    // and resetFeatureSmoothing preserves CalibrationMeta on calibrated sessions.
    resetFeatureSmoothing(calibrated);
    expect(getCalibrationMeta(calibrated)?.worldEarVert0).toBeGreaterThan(0.1);
    const hipShiftFrame = frontNeutral(3400);
    hipShiftFrame.image[7] = { x: 0.505, y: 0.15, z: 0, visibility: 0.9 };
    hipShiftFrame.image[8] = { x: 0.495, y: 0.15, z: 0, visibility: 0.9 };
    hipShiftFrame.image[11] = { x: 0.51, y: 0.30, z: 0, visibility: 0.9 };
    hipShiftFrame.image[12] = { x: 0.49, y: 0.30, z: 0, visibility: 0.9 };
    hipShiftFrame.image[23] = { x: 0.51, y: 0.84, z: 0, visibility: 0.9 };
    hipShiftFrame.image[24] = { x: 0.49, y: 0.84, z: 0, visibility: 0.9 };
    // Occluded opposite shoulder shifting vertically in side profile must not cause false shrugPct.
    hipShiftFrame.world[11] = { x: -0.04, y: -0.07, z: -0.04, visibility: 0.9 };
    const hipShiftResult = computeFeatures(hipShiftFrame, calibrated);
    expect(hipShiftResult.shrugPct).toBeLessThan(16);
    expect(sideResult.trunkLean).toBeLessThan(10);
    expect(sideResult.shrugPct).toBeLessThan(16);
    expect(sideResult.torsoRatio).toBeGreaterThan(0.82);
  });

  it('keeps torsoRatio healthy at mild pitch even after forward-leaning calibration', () => {
    const cal = new Calibrator();
    const forwardCalFrame = (t: number) => {
      const frame = poseFrame(t);
      frame.world[11] = { x: -0.1, y: 0, z: -0.11, visibility: 0.9 };
      frame.world[12] = { x: 0.1, y: 0, z: -0.11, visibility: 0.9 };
      frame.world[23] = { x: -0.05, y: 0.5, z: 0.12, visibility: 0.9 };
      frame.world[24] = { x: 0.05, y: 0.5, z: 0.12, visibility: 0.9 };
      return frame;
    };
    for (const t of [0, 800, 1600, 2400]) cal.push(forwardCalFrame(t), 'right');
    const calibrated = cal.push(forwardCalFrame(3100), 'right').cal!;

    // Standing upright with normal ~10-degree forward posture keeps torsoRatio above red/yellow threshold.
    let result = computeFeatures(poseFrame(3200), calibrated);
    for (const t of [3250, 3300]) {
      const upright = poseFrame(t);
      upright.world[11] = { x: -0.1, y: 0, z: -0.044, visibility: 0.9 };
      upright.world[12] = { x: 0.1, y: 0, z: -0.044, visibility: 0.9 };
      upright.world[23] = { x: -0.05, y: 0.5, z: 0.044, visibility: 0.9 };
      upright.world[24] = { x: 0.05, y: 0.5, z: 0.044, visibility: 0.9 };
      result = computeFeatures(upright, calibrated);
    }
    expect(result.torsoRatio).toBeGreaterThan(0.82);
  });

  it('keeps level-shouldered 64-degree front-facing lateral raises green while catching real shoulder hikes', () => {
    const cal = new Calibrator();
    const neutral = (t: number) => {
      const frame = poseFrame(t);
      frame.image[7] = { x: 0.58, y: 0.15, z: 0, visibility: 0.9 };
      frame.image[8] = { x: 0.42, y: 0.15, z: 0, visibility: 0.9 };
      frame.image[11] = { x: 0.6, y: 0.3, z: 0, visibility: 0.9 };
      frame.image[12] = { x: 0.4, y: 0.3, z: 0, visibility: 0.9 };
      frame.image[23] = { x: 0.55, y: 0.7, z: 0, visibility: 0.9 };
      frame.image[24] = { x: 0.45, y: 0.7, z: 0, visibility: 0.9 };
      return frame;
    };
    for (const t of [0, 800, 1600, 2400]) cal.push(neutral(t), 'right');
    const calibrated = cal.push(neutral(3100), 'right').cal!;

    // Raising right arm ~64 deg with level shoulders (barely ~2 deg tilt) even with slight MediaPipe deltoid upward drift stays green.
    let cleanSideRaise = computeFeatures(neutral(3200), calibrated);
    for (const t of [3250, 3300, 3350]) {
      const f = neutral(t);
      f.image[12] = { x: 0.4, y: 0.278, z: 0, visibility: 0.9 };
      f.image[14] = { x: 0.28, y: 0.24, z: 0, visibility: 0.9 };
      f.world[14] = { x: 0.35, y: 0.10, z: 0, visibility: 0.9 };
      cleanSideRaise = computeFeatures(f, calibrated);
    }
    expect(cleanSideRaise.armAngle).toBeGreaterThan(50);
    expect(cleanSideRaise.shrugPct).toBeLessThan(16);

    // Stepping back/adjusting camera pitch so BOTH ears drop equally while shoulders stay level must NOT trigger false shrug at rest.
    let sharedShiftResult = cleanSideRaise;
    for (const t of [3360, 3375, 3390]) {
      const f = neutral(t);
      f.image[7] = { x: 0.58, y: 0.19, z: 0, visibility: 0.9 };
      f.image[8] = { x: 0.42, y: 0.19, z: 0, visibility: 0.9 };
      sharedShiftResult = computeFeatures(f, calibrated);
    }
    expect(sharedShiftResult.shrugPct).toBeLessThan(16);

    // Genuine compensatory shoulder hike during lateral raise still triggers > 16%.
    let hikedSideRaise = cleanSideRaise;
    for (const t of [3400, 3450, 3500]) {
      const f = neutral(t);
      f.image[12] = { x: 0.4, y: 0.225, z: 0, visibility: 0.9 };
      f.image[14] = { x: 0.28, y: 0.24, z: 0, visibility: 0.9 };
      f.world[14] = { x: 0.35, y: 0.10, z: 0, visibility: 0.9 };
      hikedSideRaise = computeFeatures(f, calibrated);
    }
    expect(hikedSideRaise.shrugPct).toBeGreaterThan(16);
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

  it('blocks a shrugged rep with stroke presets while allowing normal comfortable lifts', () => {
    const events: RepEvent[] = [];
    const tracker = new RepTracker(PRESETS.stroke.side_raise, (event) => events.push(event));
    // Normal comfortable lift (6 deg lean, 8% scapular elevation) stays green and counts cleanly.
    let midLift;
    for (const [t, angle] of [[0, 10], [150, 30], [350, 62], [550, 45], [750, 12]] as const) {
      midLift = tracker.update(features(t, angle, 6, 8));
      if (angle === 62) expect(midLift.light).toBe('green');
    }
    expect(events).toHaveLength(1);
    expect(events[0].valid).toBe(true);

    // Clear sustained shrug (>= 32% red) blocks the rep.
    for (const [t, angle, shrug] of [[1000, 10, 0], [1150, 30, 36], [1250, 48, 36], [1350, 62, 36], [1450, 53, 36], [1550, 45, 36], [1750, 12, 36]] as const) {
      tracker.update(features(t, angle, 0, shrug));
    }
    expect(events).toHaveLength(2);
    expect(events[1].valid).toBe(false);
    expect(events[1].reasons).toContain('shrug');
  });

  it('allows natural mild lean and shoulder movement together without blocking a rep', () => {
    const events: RepEvent[] = [];
    const tracker = new RepTracker(PRESETS.stroke.front_raise, (event) => events.push(event));
    for (const [t, angle, lean, shrug] of [[0, 10, 0, 0], [150, 30, 10, 17], [350, 62, 10, 17], [550, 45, 10, 17], [750, 12, 10, 17]] as const) {
      tracker.update(features(t, angle, lean, shrug));
    }
    expect(events).toHaveLength(1);
    expect(events[0].valid).toBe(true);
    expect(events[0].reasons).toEqual([]);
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

    // Single mild yellow lean (11 deg < 16 deg red) does not block a full rep.
    for (const [t, angle, lean] of [[1000, 10, 0], [1150, 30, 11], [1350, 62, 11], [1550, 45, 11], [1750, 12, 11]] as const) {
      tracker.update(features(t, angle, lean, 0));
    }
    expect(events).toHaveLength(1);
    expect(events[0].valid).toBe(true);
  });

  it('allows staggered mild posture cues and ignores brief red transition jitter', () => {
    const events: RepEvent[] = [];
    const tracker = new RepTracker(PRESETS.stroke.side_raise, (event) => events.push(event));
    // Mild lean followed by mild shoulder movement is normal variation, not a block.
    for (const [t, angle, lean, shrug] of [
      [0, 10, 0, 0],
      [150, 28, 11, 0],
      [300, 45, 11, 0],
      [450, 62, 2, 17],
      [600, 48, 2, 17],
      [750, 12, 0, 0],
    ] as const) {
      tracker.update(features(t, angle, lean, shrug));
    }
    expect(events).toHaveLength(1);
    expect(events[0].valid).toBe(true);
    expect(events[0].reasons).toEqual([]);

    // Brief 2-frame spike (< 250ms and < 4 frames) does not falsely block a valid lift.
    for (const [t, angle, shrug] of [
      [1000, 10, 0],
      [1040, 25, 0],
      [1080, 62, 26],
      [1120, 48, 26],
      [1160, 12, 0],
    ] as const) {
      tracker.update(features(t, angle, 0, shrug));
    }
    expect(events).toHaveLength(2);
    expect(events[1].valid).toBe(true);

    // A pronounced, sustained shrug blocks; ordinary shoulder movement stays below red.
    for (const [t, angle, shrug] of [
      [2000, 10, 0],
      [2100, 28, 36],
      [2150, 40, 36],
      [2200, 50, 36],
      [2300, 64, 36],
      [2400, 50, 36],
      [2450, 40, 36],
      [2500, 14, 0],
    ] as const) {
      tracker.update(features(t, angle, 0, shrug));
    }
    expect(events).toHaveLength(3);
    expect(events[2].valid).toBe(false);
    expect(events[2].reasons).toContain('shrug');
  });

  it('updates visual warnings immediately without waiting for the 4-second audio cooldown', () => {
    const tracker = new RepTracker(PRESETS.stroke.side_raise, () => undefined);
    tracker.update(features(900, 10));
    const first = tracker.update(features(1000, 35, 11, 0));
    expect(first.message).toBe('lean_left');
    expect(first.audioCue).toBe('lean_left');

    const second = tracker.update(features(1500, 45, 0, 23));
    expect(second.message).toBe('keep_shoulders_down');
    expect(second.audioCue).toBeUndefined();
  });

  it('does not show a shoulder warning for a resting shoulder offset near the reset angle', () => {
    const tracker = new RepTracker(PRESETS.stroke.side_raise, () => undefined);
    let result;
    for (const [t, angle] of [[0, 18], [100, 20], [200, 23], [300, 28]] as const) {
      result = tracker.update(features(t, angle, 0, 30));
    }
    expect(result?.message).toBeUndefined();
    expect(result?.light).not.toBe('red');
  });

  it('does not silently block a rep on a brief 100ms 30fps red blip under RED_CONFIRM_MS', () => {
    const events: RepEvent[] = [];
    const tracker = new RepTracker(PRESETS.stroke.front_raise, (event) => events.push(event));
    for (const [t, angle, shrug] of [
      [1000, 15, 0],
      [1033, 35, 36],
      [1066, 50, 36],
      [1099, 64, 36],
      [1132, 65, 36],
      [1300, 45, 0],
      [1600, 15, 0],
    ] as const) {
      tracker.update(features(t, angle, 0, shrug));
    }
    expect(events).toHaveLength(1);
    expect(events[0].valid).toBe(true);
  });

  it('counts a clean stroke raise with mild natural shoulder elevation', () => {
    const events: RepEvent[] = [];
    const tracker = new RepTracker(PRESETS.stroke.front_raise, (event) => events.push(event));
    for (const [t, angle] of [[0, 10], [100, 28], [250, 40], [400, 55], [550, 65], [700, 45], [900, 10]] as const) {
      tracker.update(features(t, angle, 0, 20));
    }
    expect(events).toHaveLength(1);
    expect(events[0].valid).toBe(true);
    expect(events[0].reasons).not.toContain('shrug');
  });

  it('ignores tiny resting sway near high resetAngle even when targetAngle is modest', () => {
    const events: RepEvent[] = [];
    const tracker = new RepTracker({ ...PRESETS.stroke.side_raise, targetAngle: 40, resetAngle: 28 }, (event) => events.push(event));
    for (const [t, angle, shrug] of [
      [0, 22, 26],
      [200, 29, 26],
      [450, 31, 26],
      [700, 26, 26],
    ] as const) {
      tracker.update(features(t, angle, 0, shrug));
    }
    expect(events).toHaveLength(0);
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

    // Resting left arm at ~30 deg (e.g. on an armrest) does not trigger wrong-arm alerts.
    frame.world[13] = { x: -0.22, y: 0.21, z: 0, visibility: 0.9 };
    expect(
      detectArmSelectionIssue({
        frame,
        activeSide: 'right',
        selectedVisible: true,
        selectedArmAngle: 60,
        resetAngle: 18,
        targetAngle: 40,
      }),
    ).toBeNull();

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

    // Turned sideways / angled close to the camera: occluded far arm must NOT falsely trigger both_for_right.
    frame.image[11] = { x: 0.5, y: 0.3, z: 0, visibility: 0.9 };
    frame.image[12] = { x: 0.59, y: 0.3, z: 0, visibility: 0.9 };
    expect(
      detectArmSelectionIssue({
        frame,
        activeSide: 'right',
        selectedVisible: true,
        selectedArmAngle: 75,
        resetAngle: 18,
        targetAngle: 40,
      }),
    ).toBeNull();
  });

  it('distinguishes front raises from side raises and reconciles UI model labels', () => {
    const frontFrame = poseFrame(100);
    frontFrame.world[13] = { x: -0.1, y: 0, z: -0.28, visibility: 0.9 };
    expect(detectRaiseDirectionMismatch(frontFrame, 'left', 'front_raise')).toBe(false);
    expect(detectRaiseDirectionMismatch(frontFrame, 'left', 'side_raise')).toBe(true);

    // Monocular Z-compressed front raise with natural slight elbow flare must NOT flag as side raise.
    const compressedFront = poseFrame(100);
    compressedFront.image[13] = { x: 0.35, y: 0.3, z: 0, visibility: 0.9 };
    compressedFront.world[13] = { x: -0.20, y: 0, z: -0.06, visibility: 0.9 };
    expect(detectRaiseDirectionMismatch(compressedFront, 'left', 'front_raise')).toBe(false);

    // True lateral side raise during front_raise mode still triggers mismatch.
    const realSide = poseFrame(100);
    realSide.image[13] = { x: 0.22, y: 0.3, z: 0, visibility: 0.9 };
    realSide.world[13] = { x: -0.35, y: 0, z: 0, visibility: 0.9 };
    expect(detectRaiseDirectionMismatch(realSide, 'left', 'front_raise')).toBe(true);

    // Scapular-plane side raise (~35 deg slightly forward of coronal plane) must NOT falsely flag as front raise.
    const scapularSide = poseFrame(100);
    scapularSide.image[13] = { x: 0.26, y: 0.3, z: 0, visibility: 0.9 };
    scapularSide.world[13] = { x: -0.22, y: 0, z: -0.22, visibility: 0.9 };
    expect(detectRaiseDirectionMismatch(scapularSide, 'left', 'side_raise')).toBe(false);

    // Multi-person pose selection keeps lock on the closer/larger foreground user.
    const backgroundPose = Array.from({ length: 33 }, () => ({ x: 0.2, y: 0.4, z: 0, visibility: 0.9 }));
    backgroundPose[11] = { x: 0.18, y: 0.35, z: 0, visibility: 0.9 };
    backgroundPose[12] = { x: 0.26, y: 0.35, z: 0, visibility: 0.9 };
    const foregroundPose = Array.from({ length: 33 }, () => ({ x: 0.65, y: 0.45, z: 0, visibility: 0.9 }));
    foregroundPose[11] = { x: 0.55, y: 0.3, z: 0, visibility: 0.9 };
    foregroundPose[12] = { x: 0.75, y: 0.3, z: 0, visibility: 0.9 };
    expect(selectPrimaryPoseIndex([backgroundPose, foregroundPose], { x: 0.65, y: 0.3, span: 0.2 })).toBe(1);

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
