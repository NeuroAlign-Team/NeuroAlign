import type { Calibration, FrameFeatures, PoseFrame } from '../types';
import { getCalibrationMeta, imageLandmark } from './frameContext';

const VISIBILITY_MIN = 0.5;
const SMOOTHING_ALPHA = 0.4;
const LEFT_SHOULDER = 11;
const RIGHT_SHOULDER = 12;
const LEFT_EAR = 7;
const RIGHT_EAR = 8;
const LEFT_ELBOW = 13;
const RIGHT_ELBOW = 14;
const LEFT_HIP = 23;
const RIGHT_HIP = 24;

function angleDegrees(x: number, y: number): number {
  return Math.atan2(x, y) * 180 / Math.PI;
}

function angleDeltaDegrees(current: number, baseline: number): number {
  let delta = current - baseline;
  while (delta > 180) delta -= 360;
  while (delta < -180) delta += 360;
  return delta;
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
  const meta = getCalibrationMeta(cal);
  const leftShoulder = imageLandmark(f, LEFT_SHOULDER);
  const rightShoulder = imageLandmark(f, RIGHT_SHOULDER);
  const leftEar = imageLandmark(f, LEFT_EAR);
  const rightEar = imageLandmark(f, RIGHT_EAR);
  const activeShoulderIndex = cal.side === 'left' ? LEFT_SHOULDER : RIGHT_SHOULDER;
  const activeEarIndex = cal.side === 'left' ? LEFT_EAR : RIGHT_EAR;
  const activeElbowIndex = cal.side === 'left' ? LEFT_ELBOW : RIGHT_ELBOW;
  const activeShoulder = imageLandmark(f, activeShoulderIndex);
  const activeEar = imageLandmark(f, activeEarIndex);
  const activeElbow = imageLandmark(f, activeElbowIndex);
  const leftHip = imageLandmark(f, LEFT_HIP);
  const rightHip = imageLandmark(f, RIGHT_HIP);
  const leftHipWorld = f.world[LEFT_HIP];
  const rightHipWorld = f.world[RIGHT_HIP];
  const activeShoulderWorld = f.world[activeShoulderIndex];
  const activeElbowWorld = f.world[activeElbowIndex];

  const hipsFallback = !validLandmark(leftHip) || !validLandmark(rightHip);
  const fallbackEarsVisible = validLandmark(leftEar) && validLandmark(rightEar);
  // Arm elevation uses shoulder and elbow only; requiring wrist visibility drops frames
  // when pointing the arm straight toward the camera during front raises.
  const requiredVisible = cal.ok && validLandmark(leftShoulder) && validLandmark(rightShoulder) &&
    validLandmark(activeShoulder) && validLandmark(activeEar) && validLandmark(activeElbow) &&
    (hipsFallback ? fallbackEarsVisible : true);
  const activeHipWorld = cal.side === 'left' ? leftHipWorld : rightHipWorld;
  const worldUsable = validLandmark(activeShoulderWorld) &&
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
    let currentTorsoLen = cal.torsoLen;
    if (!hipsFallback && leftHip && rightHip) {
      const hipMid = { x: (leftHip.x + rightHip.x) / 2, y: (leftHip.y + rightHip.y) / 2 };
      currentTorsoLen = Math.hypot(shoulderMid.x - hipMid.x, shoulderMid.y - hipMid.y);
      trunkLean = angleDeltaDegrees(
        angleDegrees(shoulderMid.x - hipMid.x, hipMid.y - shoulderMid.y),
        cal.trunkAngle0,
      );
      torsoRatio = meta ? 1 : currentTorsoLen / cal.torsoLen;
    } else if (leftEar && rightEar) {
      const earMid = { x: (leftEar.x + rightEar.x) / 2, y: (leftEar.y + rightEar.y) / 2 };
      const earRef = meta?.earAngle0 ?? cal.trunkAngle0;
      trunkLean = angleDeltaDegrees(
        angleDegrees(earMid.x - shoulderMid.x, shoulderMid.y - earMid.y),
        earRef,
      );
      torsoRatio = 1;
    }

    shoulderTilt = angleDeltaDegrees(
      angleDegrees(rightShoulder.y - leftShoulder.y, rightShoulder.x - leftShoulder.x),
      cal.shoulderTilt0,
    );
    const shoulderWidth = Math.hypot(rightShoulder.x - leftShoulder.x, rightShoulder.y - leftShoulder.y);
    const torsoScale = cal.torsoLen > 0 && currentTorsoLen > 0 ? currentTorsoLen / cal.torsoLen : 1;
    // Keep normalization stable if the user rotates slightly in yaw, so 2D shoulderWidth
    // compression does not inflate earShoulderRatio and mask a real shoulder shrug.
    const effectiveShoulderWidth = Math.max(shoulderWidth, cal.shoulderWidth * torsoScale * 0.9);
    const earShoulderRatio = effectiveShoulderWidth > 0
      ? Math.hypot(activeEar.x - activeShoulder.x, activeEar.y - activeShoulder.y) / effectiveShoulderWidth
      : cal.earShoulder0;
    const earShrugPct = (cal.earShoulder0 - earShoulderRatio) / cal.earShoulder0 * 100;
    let verticalShrugPct = earShrugPct;
    if (meta?.earVertical0 && meta.earVertical0 > 0 && effectiveShoulderWidth > 0) {
      const verticalRatio = (activeShoulder.y - activeEar.y) / effectiveShoulderWidth;
      verticalShrugPct = (meta.earVertical0 - verticalRatio) / meta.earVertical0 * 100;
    }
    // Unilateral shoulder hike above trunk tilt also indicates a shrug even when head tilts away.
    const rawHikeDeg = Math.abs(shoulderTilt) - Math.abs(trunkLean);
    const activeRaisedHigher = cal.side === 'left'
      ? leftShoulder.y < rightShoulder.y
      : rightShoulder.y < leftShoulder.y;
    const unilateralHikePct = activeRaisedHigher && rawHikeDeg > 3 ? rawHikeDeg * 1.25 : 0;
    shrugPct = Math.max(earShrugPct, verticalShrugPct, unilateralHikePct);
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
    if (!hipsFallback && meta?.trunkPitch0 !== undefined) {
      const currentPitch = angleDegrees(shoulderMid.z - hipMid.z, hipMid.y - shoulderMid.y);
      const pitchDelta = Math.abs(angleDeltaDegrees(currentPitch, meta.trunkPitch0));
      // Use 3D torso pitch relative to calibration so stepping closer/farther does not fake forward lean.
      torsoRatio = Math.min(1, Math.cos(pitchDelta * Math.PI / 180));
    }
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
