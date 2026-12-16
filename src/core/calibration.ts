import type { Calibration, PoseFrame, Side } from '../types';
import { imageLandmark, rememberCalibrationMeta } from './frameContext';

const CALIBRATION_DURATION_MS = 3_000;
const MIN_CALIBRATION_FRAMES = 5;
const VISIBILITY_MIN = 0.5;
const MAX_CALIBRATION_SWAY_DEG = 10;

interface CalibrationSample {
  shoulderWidth: number;
  torsoLen: number;
  trunkAngle0: number;
  shoulderTilt0: number;
  earShoulder0: number;
  earAngle0: number;
  earVertical0: number;
  trunkPitch0?: number;
}

const LEFT_SHOULDER = 11;
const RIGHT_SHOULDER = 12;
const LEFT_EAR = 7;
const RIGHT_EAR = 8;
const LEFT_HIP = 23;
const RIGHT_HIP = 24;

function distance(a: { x: number; y: number }, b: { x: number; y: number }): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function mean(values: number[]): number {
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function angleDeltaDegrees(current: number, baseline: number): number {
  let delta = current - baseline;
  while (delta > 180) delta -= 360;
  while (delta < -180) delta += 360;
  return delta;
}

export class Calibrator {
  private startedAt: number | undefined;
  private lastTime: number | undefined;
  private side: Side | undefined;
  private samples: CalibrationSample[] = [];
  private calibration: Calibration | undefined;

  push(f: PoseFrame, side: Side): {
    progress: number;
    done: boolean;
    cal?: Calibration;
    hint?: 'low_visibility' | 'moved';
  } {
    if (this.side !== undefined && this.side !== side) this.reset();
    this.side = side;

    if (this.lastTime !== undefined && f.t < this.lastTime) this.reset();
    this.side = side;
    this.lastTime = f.t;

    if (this.calibration) return { progress: 1, done: true, cal: this.calibration };

    const sample = this.measure(f, side);
    let hint: 'low_visibility' | 'moved' | undefined;
    if (!sample) {
      hint = 'low_visibility';
    } else if (
      this.samples.length > 0 &&
      Math.abs(angleDeltaDegrees(sample.trunkAngle0, this.samples[0].trunkAngle0)) > MAX_CALIBRATION_SWAY_DEG
    ) {
      hint = 'moved';
    } else {
      this.startedAt ??= f.t;
      this.samples.push(sample);
    }

    const elapsed = this.startedAt === undefined ? 0 : Math.max(0, f.t - this.startedAt);
    const progress = Math.min(1, elapsed / CALIBRATION_DURATION_MS);
    if (progress < 1 || this.samples.length < MIN_CALIBRATION_FRAMES) {
      return { progress, done: false, ...(hint ? { hint } : {}) };
    }

    const pitchSamples = this.samples
      .map((value) => value.trunkPitch0)
      .filter((value): value is number => value !== undefined && Number.isFinite(value));

    this.calibration = {
      shoulderWidth: mean(this.samples.map((value) => value.shoulderWidth)),
      torsoLen: mean(this.samples.map((value) => value.torsoLen)),
      trunkAngle0: mean(this.samples.map((value) => value.trunkAngle0)),
      shoulderTilt0: mean(this.samples.map((value) => value.shoulderTilt0)),
      earShoulder0: mean(this.samples.map((value) => value.earShoulder0)),
      side,
      ok: true,
    };
    rememberCalibrationMeta(this.calibration, {
      earAngle0: mean(this.samples.map((value) => value.earAngle0)),
      calibratedWithHips: true,
      earVertical0: mean(this.samples.map((value) => value.earVertical0)),
      ...(pitchSamples.length > 0 ? { trunkPitch0: mean(pitchSamples) } : {}),
    });
    return { progress: 1, done: true, cal: this.calibration };
  }

  private measure(f: PoseFrame, side: Side): CalibrationSample | undefined {
    const leftShoulder = imageLandmark(f, LEFT_SHOULDER);
    const rightShoulder = imageLandmark(f, RIGHT_SHOULDER);
    const leftEar = imageLandmark(f, LEFT_EAR);
    const rightEar = imageLandmark(f, RIGHT_EAR);
    const leftHip = imageLandmark(f, LEFT_HIP);
    const rightHip = imageLandmark(f, RIGHT_HIP);
    const activeShoulder = side === 'left' ? leftShoulder : rightShoulder;
    const activeEar = side === 'left' ? leftEar : rightEar;
    const required = [leftShoulder, rightShoulder, leftHip, rightHip, activeShoulder, activeEar];

    if (required.some((landmark) => !landmark || landmark.visibility < VISIBILITY_MIN)) {
      return undefined;
    }

    const shoulderMid = {
      x: (leftShoulder!.x + rightShoulder!.x) / 2,
      y: (leftShoulder!.y + rightShoulder!.y) / 2,
    };
    const hipMid = {
      x: (leftHip!.x + rightHip!.x) / 2,
      y: (leftHip!.y + rightHip!.y) / 2,
    };
    const shoulderWidth = distance(leftShoulder!, rightShoulder!);
    const torsoLen = distance(shoulderMid, hipMid);
    const earShoulder0 = distance(activeEar!, activeShoulder!) / shoulderWidth;
    const earVertical0 = (activeShoulder!.y - activeEar!.y) / shoulderWidth;

    if (shoulderWidth <= 0 || torsoLen <= 0 || earShoulder0 <= 0) return undefined;

    const trunkAngle0 = Math.atan2(shoulderMid.x - hipMid.x, hipMid.y - shoulderMid.y) * 180 / Math.PI;
    const bothEarsVisible = leftEar && rightEar && leftEar.visibility >= VISIBILITY_MIN && rightEar.visibility >= VISIBILITY_MIN;
    const earMid = bothEarsVisible
      ? { x: (leftEar.x + rightEar.x) / 2, y: (leftEar.y + rightEar.y) / 2 }
      : { x: activeEar!.x, y: activeEar!.y };
    const earAngle0 = Math.atan2(earMid.x - shoulderMid.x, shoulderMid.y - earMid.y) * 180 / Math.PI;

    const lShoulderW = f.world[LEFT_SHOULDER];
    const rShoulderW = f.world[RIGHT_SHOULDER];
    const lHipW = f.world[LEFT_HIP];
    const rHipW = f.world[RIGHT_HIP];
    let trunkPitch0: number | undefined;
    if (
      lShoulderW && rShoulderW && lHipW && rHipW &&
      lShoulderW.visibility >= VISIBILITY_MIN && rShoulderW.visibility >= VISIBILITY_MIN &&
      lHipW.visibility >= VISIBILITY_MIN && rHipW.visibility >= VISIBILITY_MIN
    ) {
      const sMidW = {
        y: (lShoulderW.y + rShoulderW.y) / 2,
        z: (lShoulderW.z + rShoulderW.z) / 2,
      };
      const hMidW = {
        y: (lHipW.y + rHipW.y) / 2,
        z: (lHipW.z + rHipW.z) / 2,
      };
      trunkPitch0 = Math.atan2(sMidW.z - hMidW.z, hMidW.y - sMidW.y) * 180 / Math.PI;
    }

    return {
      shoulderWidth,
      torsoLen,
      trunkAngle0,
      shoulderTilt0: Math.atan2(rightShoulder!.y - leftShoulder!.y, rightShoulder!.x - leftShoulder!.x) * 180 / Math.PI,
      earShoulder0,
      earAngle0,
      earVertical0,
      ...(trunkPitch0 !== undefined ? { trunkPitch0 } : {}),
    };
  }

  private reset(): void {
    this.startedAt = undefined;
    this.lastTime = undefined;
    this.side = undefined;
    this.samples = [];
    this.calibration = undefined;
  }
}
