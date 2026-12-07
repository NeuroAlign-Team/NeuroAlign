import type { Calibration, PoseFrame, Side } from '../types';
import { imageLandmark } from './frameContext';

const CALIBRATION_DURATION_MS = 3_000;
const MIN_CALIBRATION_FRAMES = 5;
const VISIBILITY_MIN = 0.5;

interface CalibrationSample {
  shoulderWidth: number;
  torsoLen: number;
  trunkAngle0: number;
  shoulderTilt0: number;
  earShoulder0: number;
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

export class Calibrator {
  private startedAt: number | undefined;
  private lastTime: number | undefined;
  private side: Side | undefined;
  private samples: CalibrationSample[] = [];
  private calibration: Calibration | undefined;

  push(f: PoseFrame, side: Side): { progress: number; done: boolean; cal?: Calibration } {
    if (this.side !== undefined && this.side !== side) this.reset();
    this.side = side;

    if (this.lastTime !== undefined && f.t < this.lastTime) this.reset();
    this.side = side;
    this.lastTime = f.t;

    if (this.calibration) return { progress: 1, done: true, cal: this.calibration };

    const sample = this.measure(f, side);
    if (sample) {
      this.startedAt ??= f.t;
      this.samples.push(sample);
    }

    const elapsed = this.startedAt === undefined ? 0 : Math.max(0, f.t - this.startedAt);
    const progress = Math.min(1, elapsed / CALIBRATION_DURATION_MS);
    if (progress < 1 || this.samples.length < MIN_CALIBRATION_FRAMES) {
      return { progress, done: false };
    }

    this.calibration = {
      shoulderWidth: mean(this.samples.map((value) => value.shoulderWidth)),
      torsoLen: mean(this.samples.map((value) => value.torsoLen)),
      trunkAngle0: mean(this.samples.map((value) => value.trunkAngle0)),
      shoulderTilt0: mean(this.samples.map((value) => value.shoulderTilt0)),
      earShoulder0: mean(this.samples.map((value) => value.earShoulder0)),
      side,
      ok: true,
    };
    return { progress: 1, done: true, cal: this.calibration };
  }

  private measure(f: PoseFrame, side: Side): CalibrationSample | undefined {
    const leftShoulder = imageLandmark(f, LEFT_SHOULDER);
    const rightShoulder = imageLandmark(f, RIGHT_SHOULDER);
    const leftHip = imageLandmark(f, LEFT_HIP);
    const rightHip = imageLandmark(f, RIGHT_HIP);
    const activeShoulder = side === 'left' ? leftShoulder : rightShoulder;
    const activeEar = imageLandmark(f, side === 'left' ? LEFT_EAR : RIGHT_EAR);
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

    if (shoulderWidth <= 0 || torsoLen <= 0 || earShoulder0 <= 0) return undefined;

    return {
      shoulderWidth,
      torsoLen,
      trunkAngle0: Math.atan2(shoulderMid.x - hipMid.x, hipMid.y - shoulderMid.y) * 180 / Math.PI,
      shoulderTilt0: Math.atan2(rightShoulder!.y - leftShoulder!.y, rightShoulder!.x - leftShoulder!.x) * 180 / Math.PI,
      earShoulder0,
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
