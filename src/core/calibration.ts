import type { Calibration, PoseFrame, Side } from '../types';
import { imageLandmark, rememberCalibrationMeta } from './frameContext';
import { measureWorldArmAngle } from './poseLogic';

const CALIBRATION_DURATION_MS = 3_000;
const MIN_CALIBRATION_FRAMES = 5;
const VISIBILITY_MIN = 0.5;
const MAX_CALIBRATION_SWAY_DEG = 10;
const MAX_SAMPLE_GAP_MS = 1_000;

interface CalibrationSample {
  shoulderWidth: number;
  torsoLen: number;
  trunkAngle0: number;
  shoulderTilt0: number;
  earShoulder0: number;
  earAngle0: number;
  earVertical0: number;
  earPerTorso0: number;
  otherEarShoulder0?: number;
  otherEarVertical0?: number;
  worldEarVert0?: number;
  worldHike0?: number;
  trunkPitch0?: number;
  restingArmAngle0?: number;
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
  private lastSampleAt: number | undefined;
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

    if (this.lastSampleAt !== undefined && f.t - this.lastSampleAt > MAX_SAMPLE_GAP_MS) {
      this.startedAt = undefined;
      this.lastSampleAt = undefined;
      this.samples = [];
    }

    const sample = this.measure(f, side);
    let hint: 'low_visibility' | 'moved' | undefined;
    if (!sample) {
      hint = 'low_visibility';
    } else if (
      this.samples.length > 0 &&
      (
        Math.abs(angleDeltaDegrees(sample.trunkAngle0, this.samples[0].trunkAngle0)) > MAX_CALIBRATION_SWAY_DEG ||
        Math.abs(angleDeltaDegrees(sample.earAngle0, this.samples[0].earAngle0)) > MAX_CALIBRATION_SWAY_DEG
      )
    ) {
      hint = 'moved';
    } else {
      this.startedAt ??= f.t;
      this.lastSampleAt = f.t;
      this.samples.push(sample);
    }

    const elapsed = this.startedAt === undefined ? 0 : Math.max(0, f.t - this.startedAt);
    const progress = Math.min(1, elapsed / CALIBRATION_DURATION_MS);
    if (progress < 1 || this.samples.length < MIN_CALIBRATION_FRAMES) {
      return { progress, done: false, ...(hint ? { hint } : {}) };
    }

    const otherEarShoulderSamples = this.samples
      .map((value) => value.otherEarShoulder0)
      .filter((value): value is number => value !== undefined && Number.isFinite(value));
    const otherEarVerticalSamples = this.samples
      .map((value) => value.otherEarVertical0)
      .filter((value): value is number => value !== undefined && Number.isFinite(value));
    const worldEarVertSamples = this.samples
      .map((value) => value.worldEarVert0)
      .filter((value): value is number => value !== undefined && Number.isFinite(value));
    const worldHikeSamples = this.samples
      .map((value) => value.worldHike0)
      .filter((value): value is number => value !== undefined && Number.isFinite(value));
    const pitchSamples = this.samples
      .map((value) => value.trunkPitch0)
      .filter((value): value is number => value !== undefined && Number.isFinite(value));
    const restingArmSamples = this.samples
      .map((value) => value.restingArmAngle0)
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
      earPerTorso0: mean(this.samples.map((value) => value.earPerTorso0)),
      ...(otherEarShoulderSamples.length > 0 ? { otherEarShoulder0: mean(otherEarShoulderSamples) } : {}),
      ...(otherEarVerticalSamples.length > 0 ? { otherEarVertical0: mean(otherEarVerticalSamples) } : {}),
      ...(worldEarVertSamples.length > 0 ? { worldEarVert0: mean(worldEarVertSamples) } : {}),
      ...(worldHikeSamples.length > 0 ? { worldHike0: mean(worldHikeSamples) } : {}),
      ...(pitchSamples.length > 0 ? { trunkPitch0: mean(pitchSamples) } : {}),
      ...(restingArmSamples.length > 0 ? { restingArmAngle0: mean(restingArmSamples) } : {}),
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
    const earDist = distance(activeEar!, activeShoulder!);
    const earShoulder0 = earDist / shoulderWidth;
    const earPerTorso0 = earDist / torsoLen;
    const earVertical0 = (activeShoulder!.y - activeEar!.y) / shoulderWidth;
    const otherShoulder = side === 'left' ? rightShoulder : leftShoulder;
    const otherEar = side === 'left' ? rightEar : leftEar;
    const otherEarShoulder0 = otherEar && otherEar.visibility >= VISIBILITY_MIN
      ? distance(otherEar, otherShoulder!) / shoulderWidth
      : undefined;
    const otherEarVertical0 = otherEar && otherEar.visibility >= VISIBILITY_MIN
      ? (otherShoulder!.y - otherEar.y) / shoulderWidth
      : undefined;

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
    const activeShoulderW = side === 'left' ? lShoulderW : rShoulderW;
    const otherShoulderW = side === 'left' ? rShoulderW : lShoulderW;
    const activeEarW = side === 'left' ? f.world[LEFT_EAR] : f.world[RIGHT_EAR];
    let trunkPitch0: number | undefined;
    let worldEarVert0: number | undefined;
    let worldHike0: number | undefined;
    if (
      lShoulderW && rShoulderW && lHipW && rHipW &&
      lShoulderW.visibility >= VISIBILITY_MIN && rShoulderW.visibility >= VISIBILITY_MIN &&
      lHipW.visibility >= VISIBILITY_MIN && rHipW.visibility >= VISIBILITY_MIN
    ) {
      const sMidW = {
        x: (lShoulderW.x + rShoulderW.x) / 2,
        y: (lShoulderW.y + rShoulderW.y) / 2,
        z: (lShoulderW.z + rShoulderW.z) / 2,
      };
      const hMidW = {
        x: (lHipW.x + rHipW.x) / 2,
        y: (lHipW.y + rHipW.y) / 2,
        z: (lHipW.z + rHipW.z) / 2,
      };
      trunkPitch0 = Math.atan2(sMidW.z - hMidW.z, hMidW.y - sMidW.y) * 180 / Math.PI;
      if (activeEarW && activeEarW.visibility >= VISIBILITY_MIN && activeShoulderW && otherShoulderW) {
        const vert = activeShoulderW.y - activeEarW.y;
        if (vert > 0.05) worldEarVert0 = vert;
        const upLen = Math.hypot(sMidW.x - hMidW.x, sMidW.y - hMidW.y, sMidW.z - hMidW.z);
        if (upLen > 0.05) {
          worldHike0 = (
            (activeShoulderW.x - otherShoulderW.x) * (sMidW.x - hMidW.x) +
            (activeShoulderW.y - otherShoulderW.y) * (sMidW.y - hMidW.y) +
            (activeShoulderW.z - otherShoulderW.z) * (sMidW.z - hMidW.z)
          ) / upLen;
        }
      }
    }

    const restingArmAngle0 = measureWorldArmAngle(f, side) ?? undefined;

    return {
      shoulderWidth,
      torsoLen,
      trunkAngle0,
      shoulderTilt0: Math.atan2(rightShoulder!.y - leftShoulder!.y, rightShoulder!.x - leftShoulder!.x) * 180 / Math.PI,
      earShoulder0,
      earAngle0,
      earVertical0,
      earPerTorso0,
      ...(otherEarShoulder0 !== undefined && otherEarShoulder0 > 0 ? { otherEarShoulder0 } : {}),
      ...(otherEarVertical0 !== undefined && otherEarVertical0 > 0 ? { otherEarVertical0 } : {}),
      ...(worldEarVert0 !== undefined ? { worldEarVert0 } : {}),
      ...(worldHike0 !== undefined ? { worldHike0 } : {}),
      ...(trunkPitch0 !== undefined ? { trunkPitch0 } : {}),
      ...(restingArmAngle0 !== undefined ? { restingArmAngle0 } : {}),
    };
  }

  private reset(): void {
    this.startedAt = undefined;
    this.lastTime = undefined;
    this.lastSampleAt = undefined;
    this.side = undefined;
    this.samples = [];
    this.calibration = undefined;
  }
}
