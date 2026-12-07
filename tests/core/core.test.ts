import { describe, expect, it } from 'vitest';
import type { Calibration, FrameFeatures, Landmark, PoseFrame, Thresholds } from '../../src/types';
import { Calibrator } from '../../src/core/calibration';
import { computeFeatures } from '../../src/core/features';
import { rememberFrameDimensions } from '../../src/core/frameContext';
import { RepTracker } from '../../src/core/stateMachine';

function poseFrame(t: number, hideHips = false): PoseFrame {
  const image: Landmark[] = Array.from({ length: 33 }, () => ({ x: 0.5, y: 0.5, z: 0, visibility: 0.9 }));
  image[7] = { x: 0.42, y: 0.15, z: 0, visibility: 0.9 };
  image[8] = { x: 0.58, y: 0.15, z: 0, visibility: 0.9 };
  image[11] = { x: 0.4, y: 0.3, z: 0, visibility: 0.9 };
  image[12] = { x: 0.6, y: 0.3, z: 0, visibility: 0.9 };
  image[15] = { x: 0.4, y: 0.2, z: 0, visibility: 0.9 };
  image[16] = { x: 0.6, y: 0.2, z: 0, visibility: 0.9 };
  image[23] = { x: 0.45, y: 0.7, z: 0, visibility: hideHips ? 0.1 : 0.9 };
  image[24] = { x: 0.55, y: 0.7, z: 0, visibility: hideHips ? 0.1 : 0.9 };
  const world: Landmark[] = Array.from({ length: 33 }, () => ({ x: 0, y: 0, z: 0, visibility: 0.9 }));
  world[11] = { x: -0.1, y: 0, z: 0, visibility: 0.9 };
  world[12] = { x: 0.1, y: 0, z: 0, visibility: 0.9 };
  world[15] = { x: -0.1, y: -0.5, z: 0, visibility: 0.9 };
  world[16] = { x: 0.1, y: -0.5, z: 0, visibility: 0.9 };
  world[23] = { x: -0.05, y: 0.5, z: 0, visibility: 0.9 };
  world[24] = { x: 0.05, y: 0.5, z: 0, visibility: 0.9 };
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

function features(t: number, armAngle: number, trunkLean = 0): FrameFeatures {
  return { t, trunkLean, shoulderTilt: 0, shrugPct: 0, torsoRatio: 1, armAngle, visible: true, hipsFallback: false };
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
    const result = computeFeatures(poseFrame(200, true), calibration);
    expect(result.visible).toBe(true);
    expect(result.hipsFallback).toBe(true);
  });
});

describe('RepTracker', () => {
  it('counts a clean rep when the arm reaches the target and returns to reset', () => {
    const events: Parameters<ConstructorParameters<typeof RepTracker>[1]>[0][] = [];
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
    const events: Parameters<ConstructorParameters<typeof RepTracker>[1]>[0][] = [];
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
});
