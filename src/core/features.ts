import type { Calibration, FrameFeatures, PoseFrame } from '../types';
import { imageLandmark } from './frameContext';

const VISIBILITY_MIN = 0.5;
const SMOOTHING_ALPHA = 0.4;
const LEFT_SHOULDER = 11;
const RIGHT_SHOULDER = 12;
const LEFT_EAR = 7;
const RIGHT_EAR = 8;
const LEFT_WRIST = 15;
const RIGHT_WRIST = 16;
const LEFT_ELBOW = 13;
const RIGHT_ELBOW = 14;
const LEFT_HIP = 23;
const RIGHT_HIP = 24;

function angleDegrees(x: number, y: number): number {
  return Math.atan2(x, y) * 180 / Math.PI;
}

function validLandmark(landmark: { x: number; y: number; z: number; visibility: number } | undefined): boolean {
  return !!landmark && Number.isFinite(landmark.x) && Number.isFinite(landmark.y) &&
    Number.isFinite(landmark.z) && landmark.visibility >= VISIBILITY_MIN;
}

function smooth(previous: FrameFeatures | undefined, current: FrameFeatures): FrameFeatures {
  if (!previous || current.t < previous.t || !current.visible || !previous.visible) return current;
  const blend = (before: number, now: number) => before + SMOOTHING_ALPHA * (now - before);
  return {
    ...current,
    trunkLean: blend(previous.trunkLean, current.trunkLean),
    shoulderTilt: blend(previous.shoulderTilt, current.shoulderTilt),
    shrugPct: blend(previous.shrugPct, current.shrugPct),
    torsoRatio: blend(previous.torsoRatio, current.torsoRatio),
    armAngle: blend(previous.armAngle, current.armAngle),
  };
}

const previousByCalibration = new WeakMap<Calibration, FrameFeatures>();

export function computeFeatures(_f: PoseFrame, _cal: Calibration): FrameFeatures {
  const f = _f;
  const cal = _cal;
  const leftShoulder = imageLandmark(f, LEFT_SHOULDER);
  const rightShoulder = imageLandmark(f, RIGHT_SHOULDER);
  const leftEar = imageLandmark(f, LEFT_EAR);
  const rightEar = imageLandmark(f, RIGHT_EAR);
  const activeShoulderIndex = cal.side === 'left' ? LEFT_SHOULDER : RIGHT_SHOULDER;
  const activeEarIndex = cal.side === 'left' ? LEFT_EAR : RIGHT_EAR;
  const activeWristIndex = cal.side === 'left' ? LEFT_WRIST : RIGHT_WRIST;
  const activeElbowIndex = cal.side === 'left' ? LEFT_ELBOW : RIGHT_ELBOW;
  const activeShoulder = imageLandmark(f, activeShoulderIndex);
  const activeEar = imageLandmark(f, activeEarIndex);
  const activeWrist = f.image[activeWristIndex];
  const activeElbow = imageLandmark(f, activeElbowIndex);
  const leftHip = imageLandmark(f, LEFT_HIP);
  const rightHip = imageLandmark(f, RIGHT_HIP);
  const leftHipWorld = f.world[LEFT_HIP];
  const rightHipWorld = f.world[RIGHT_HIP];
  const activeShoulderWorld = f.world[activeShoulderIndex];
  const activeWristWorld = f.world[activeWristIndex];
  const activeElbowWorld = f.world[activeElbowIndex];

  const hipsFallback = !validLandmark(leftHip) || !validLandmark(rightHip);
  const fallbackEarsVisible = validLandmark(leftEar) && validLandmark(rightEar);
  const requiredVisible = cal.ok && validLandmark(leftShoulder) && validLandmark(rightShoulder) &&
    validLandmark(activeShoulder) && validLandmark(activeEar) && validLandmark(activeElbow) && validLandmark(activeWrist) &&
    (hipsFallback ? fallbackEarsVisible : true);
  const activeHipWorld = cal.side === 'left' ? leftHipWorld : rightHipWorld;
  const worldUsable = validLandmark(activeShoulderWorld) && validLandmark(activeWristWorld) &&
    validLandmark(activeElbowWorld) && validLandmark(activeHipWorld) && validLandmark(leftHipWorld) &&
    validLandmark(rightHipWorld) && validLandmark(f.world[LEFT_SHOULDER]) && validLandmark(f.world[RIGHT_SHOULDER]);
  const visible = requiredVisible && worldUsable && cal.shoulderWidth > 0 && cal.torsoLen > 0 && cal.earShoulder0 > 0;

  let trunkLean = 0;
  let shoulderTilt = 0;
  let shrugPct = 0;
  let torsoRatio = 1;
  let armAngle = 0;

  if (leftShoulder && rightShoulder && activeShoulder && activeEar) {
    const shoulderMid = {
      x: (leftShoulder.x + rightShoulder.x) / 2,
      y: (leftShoulder.y + rightShoulder.y) / 2,
    };
    if (!hipsFallback && leftHip && rightHip) {
      const hipMid = { x: (leftHip.x + rightHip.x) / 2, y: (leftHip.y + rightHip.y) / 2 };
      trunkLean = angleDegrees(shoulderMid.x - hipMid.x, hipMid.y - shoulderMid.y) - cal.trunkAngle0;
      torsoRatio = Math.hypot(shoulderMid.x - hipMid.x, shoulderMid.y - hipMid.y) / cal.torsoLen;
    } else if (leftEar && rightEar) {
      const earMid = { x: (leftEar.x + rightEar.x) / 2, y: (leftEar.y + rightEar.y) / 2 };
      trunkLean = angleDegrees(earMid.x - shoulderMid.x, shoulderMid.y - earMid.y) - cal.trunkAngle0;
      torsoRatio = 1;
    }

    shoulderTilt = angleDegrees(rightShoulder.y - leftShoulder.y, rightShoulder.x - leftShoulder.x) - cal.shoulderTilt0;
    const shoulderWidth = Math.hypot(rightShoulder.x - leftShoulder.x, rightShoulder.y - leftShoulder.y);
    const earShoulderRatio = shoulderWidth > 0
      ? Math.hypot(activeEar.x - activeShoulder.x, activeEar.y - activeShoulder.y) / shoulderWidth
      : cal.earShoulder0;
    shrugPct = (cal.earShoulder0 - earShoulderRatio) / cal.earShoulder0 * 100;
  }

  if (worldUsable && activeShoulderWorld && activeElbowWorld && leftHipWorld && rightHipWorld) {
    const leftShoulderWorld = f.world[LEFT_SHOULDER];
    const rightShoulderWorld = f.world[RIGHT_SHOULDER];
    if (!leftShoulderWorld || !rightShoulderWorld) return { ...smooth(previousByCalibration.get(cal), {
      t: f.t, trunkLean, shoulderTilt, shrugPct, torsoRatio, armAngle, visible: false, hipsFallback,
    }), visible: false };
    // Shoulder flexion/abduction is the upper-arm vector (shoulder to elbow)
    // relative to the torso axis. Wrist position would change the result when
    // the patient bends their elbow. Midpoints reduce sensitivity to torso tilt.
    const shoulderMid = {
      x: (leftShoulderWorld.x + rightShoulderWorld.x) / 2,
      y: (leftShoulderWorld.y + rightShoulderWorld.y) / 2,
      z: (leftShoulderWorld.z + rightShoulderWorld.z) / 2,
    };
    const hipMid = {
      x: (leftHipWorld.x + rightHipWorld.x) / 2,
      y: (leftHipWorld.y + rightHipWorld.y) / 2,
      z: (leftHipWorld.z + rightHipWorld.z) / 2,
    };
    const torso = { x: hipMid.x - shoulderMid.x, y: hipMid.y - shoulderMid.y, z: hipMid.z - shoulderMid.z };
    const arm = { x: activeElbowWorld.x - activeShoulderWorld.x, y: activeElbowWorld.y - activeShoulderWorld.y, z: activeElbowWorld.z - activeShoulderWorld.z };
    const denominator = Math.hypot(torso.x, torso.y, torso.z) * Math.hypot(arm.x, arm.y, arm.z);
    if (denominator > 0) {
      const cosine = Math.max(-1, Math.min(1, (torso.x * arm.x + torso.y * arm.y + torso.z * arm.z) / denominator));
      armAngle = Math.acos(cosine) * 180 / Math.PI;
    }
  }

  const raw: FrameFeatures = {
    t: f.t,
    trunkLean,
    shoulderTilt,
    shrugPct,
    torsoRatio,
    armAngle,
    visible,
    hipsFallback,
  };
  const result = smooth(previousByCalibration.get(cal), raw);
  if (visible) previousByCalibration.set(cal, result);
  return result;
}
