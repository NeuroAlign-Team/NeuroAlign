import type { Exercise, PoseFrame, RepEvent, Side, Thresholds } from '../types';

export interface ReachSample {
  angle: number;
  at: number;
}

export type ArmSelectionIssue =
  | 'left_for_right'
  | 'right_for_left'
  | 'both_for_left'
  | 'both_for_right';

export const REACH_REST_SAMPLES = 5;
export const REACH_STABLE_WINDOW = 5;
const REACH_WINDOW_MS = 1_100;
const REACH_MIN_LIFT_DEGREES = 6;

type Vec3 = { x: number; y: number; z: number };
const sub3 = (a: Vec3, b: Vec3): Vec3 => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });
const dot3 = (a: Vec3, b: Vec3): number => a.x * b.x + a.y * b.y + a.z * b.z;
const len3 = (v: Vec3): number => Math.hypot(v.x, v.y, v.z);
const norm3 = (v: Vec3): Vec3 => {
  const length = len3(v);
  return length > 1e-6 ? { x: v.x / length, y: v.y / length, z: v.z / length } : { x: 0, y: 0, z: 0 };
};
const cross3 = (a: Vec3, b: Vec3): Vec3 => ({
  x: a.y * b.z - a.z * b.y,
  y: a.z * b.x - a.x * b.z,
  z: a.x * b.y - a.y * b.x,
});

function median(values: number[]): number {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

/** Highest median from a short continuous window, excluding resting pose and isolated spikes. */
export function stableReachEstimate(samples: ReachSample[]): number {
  if (samples.length < REACH_REST_SAMPLES + REACH_STABLE_WINDOW) return 0;
  const restingAngle = median(samples.slice(0, REACH_REST_SAMPLES).map((sample) => sample.angle));
  const activeSamples = samples.slice(REACH_REST_SAMPLES);
  let highestStableAngle = 0;
  for (let end = REACH_STABLE_WINDOW; end <= activeSamples.length; end++) {
    const window = activeSamples.slice(end - REACH_STABLE_WINDOW, end);
    if (window[window.length - 1].at - window[0].at > REACH_WINDOW_MS) continue;
    const stableAngle = median(window.map((sample) => sample.angle));
    if (stableAngle - restingAngle >= REACH_MIN_LIFT_DEGREES) {
      highestStableAngle = Math.max(highestStableAngle, stableAngle);
    }
  }
  return Math.round(highestStableAngle);
}

export function landmarkInView(
  landmark: { x: number; y: number; visibility: number } | undefined,
  minVisibility: number,
): boolean {
  return Boolean(
    landmark
    && Number.isFinite(landmark.x)
    && Number.isFinite(landmark.y)
    && landmark.visibility >= minVisibility
    && landmark.x >= 0
    && landmark.x <= 1
    && landmark.y >= 0
    && landmark.y <= 1,
  );
}

/** Verify shoulders and active shoulder/elbow are visible without failing on wrist self-occlusion. */
export function isSelectedArmVisible(frame: PoseFrame, side: Side): boolean {
  const shoulderIndex = side === 'left' ? 11 : 12;
  const elbowIndex = side === 'left' ? 13 : 14;
  const shoulderWorld = frame.world[shoulderIndex];
  const elbowWorld = frame.world[elbowIndex];
  return (
    landmarkInView(frame.image[11], 0.5)
    && landmarkInView(frame.image[12], 0.5)
    && landmarkInView(frame.image[shoulderIndex], 0.5)
    && landmarkInView(frame.image[elbowIndex], 0.5)
    && Boolean(shoulderWorld && shoulderWorld.visibility >= 0.5 && elbowWorld && elbowWorld.visibility >= 0.5)
  );
}

export function measureWorldArmAngle(frame: PoseFrame, side: Side): number | null {
  const shoulderIndex = side === 'left' ? 11 : 12;
  const elbowIndex = side === 'left' ? 13 : 14;
  const shoulder = frame.world[shoulderIndex];
  const elbow = frame.world[elbowIndex];
  const lShoulder = frame.world[11];
  const rShoulder = frame.world[12];
  const lHip = frame.world[23];
  const rHip = frame.world[24];
  if (!shoulder || !elbow || shoulder.visibility < 0.5 || elbow.visibility < 0.5) return null;
  let torso: Vec3 = { x: 0, y: 1, z: 0 };
  if (
    lShoulder && rShoulder && lHip && rHip
    && lShoulder.visibility >= 0.5 && rShoulder.visibility >= 0.5
    && lHip.visibility >= 0.5 && rHip.visibility >= 0.5
  ) {
    const sMid = { x: (lShoulder.x + rShoulder.x) / 2, y: (lShoulder.y + rShoulder.y) / 2, z: (lShoulder.z + rShoulder.z) / 2 };
    const hMid = { x: (lHip.x + rHip.x) / 2, y: (lHip.y + rHip.y) / 2, z: (lHip.z + rHip.z) / 2 };
    const candidate = sub3(hMid, sMid);
    if (len3(candidate) > 1e-5) torso = candidate;
  }
  const arm = sub3(elbow, shoulder);
  const denom = len3(torso) * len3(arm);
  if (denom <= 1e-6) return null;
  const cos = Math.max(-1, Math.min(1, dot3(torso, arm) / denom));
  return Math.acos(cos) * 180 / Math.PI;
}

/** Detect whether the raised upper arm is oriented sideways (abduction) or forward (flexion) in 3D chest coordinates. */
export function detectRaiseDirectionMismatch(frame: PoseFrame, side: Side, expected: Exercise): boolean {
  const lShoulder = frame.world[11];
  const rShoulder = frame.world[12];
  const activeShoulder = frame.world[side === 'left' ? 11 : 12];
  const activeElbow = frame.world[side === 'left' ? 13 : 14];
  const lHip = frame.world[23];
  const rHip = frame.world[24];
  if (
    !lShoulder || !rShoulder || !activeShoulder || !activeElbow
    || lShoulder.visibility < 0.5 || rShoulder.visibility < 0.5
    || activeShoulder.visibility < 0.5 || activeElbow.visibility < 0.5
  ) {
    return false;
  }
  let up: Vec3 = { x: 0, y: -1, z: 0 };
  if (lHip && rHip && lHip.visibility >= 0.5 && rHip.visibility >= 0.5) {
    const sMid = { x: (lShoulder.x + rShoulder.x) / 2, y: (lShoulder.y + rShoulder.y) / 2, z: (lShoulder.z + rShoulder.z) / 2 };
    const hMid = { x: (lHip.x + rHip.x) / 2, y: (lHip.y + rHip.y) / 2, z: (lHip.z + rHip.z) / 2 };
    const cand = sub3(sMid, hMid);
    if (len3(cand) > 1e-5) up = norm3(cand);
  }
  const shoulderSpan = side === 'left' ? sub3(lShoulder, rShoulder) : sub3(rShoulder, lShoulder);
  const lateralRaw = {
    x: shoulderSpan.x - up.x * dot3(shoulderSpan, up),
    y: shoulderSpan.y - up.y * dot3(shoulderSpan, up),
    z: shoulderSpan.z - up.z * dot3(shoulderSpan, up),
  };
  if (len3(lateralRaw) < 1e-4) return false;
  const lateralAxis = norm3(lateralRaw);
  const forwardAxis = norm3(cross3(up, lateralAxis));
  const arm = sub3(activeElbow, activeShoulder);
  const horiz = {
    x: arm.x - up.x * dot3(arm, up),
    y: arm.y - up.y * dot3(arm, up),
    z: arm.z - up.z * dot3(arm, up),
  };
  const sideComp = dot3(horiz, lateralAxis);
  const frontComp = Math.abs(dot3(horiz, forwardAxis));

  // Cross-check 2D image elbow abduction so monocular Z compression does not flag front raises as side raises.
  const imgL = frame.image[11];
  const imgR = frame.image[12];
  // When turned sharply sideways to the camera, shoulder Z span is noisy so skip direction mismatch.
  if (imgL && imgR && Math.abs(imgL.x - imgR.x) < 0.08) return false;
  const imgActiveS = frame.image[side === 'left' ? 11 : 12];
  const imgActiveE = frame.image[side === 'left' ? 13 : 14];
  let elbowOut2d: number | null = null;
  if (
    imgL && imgR && imgActiveS && imgActiveE &&
    imgL.visibility >= 0.5 && imgR.visibility >= 0.5 &&
    imgActiveS.visibility >= 0.5 && imgActiveE.visibility >= 0.5
  ) {
    const sw2d = Math.hypot(imgL.x - imgR.x, imgL.y - imgR.y);
    if (sw2d > 1e-4) {
      elbowOut2d = Math.abs(imgActiveE.x - imgActiveS.x) / sw2d;
    }
  }

  if (expected === 'front_raise') {
    const lateralWorld = sideComp > Math.max(0.14, frontComp * 1.8);
    if (!lateralWorld) return false;
    return elbowOut2d === null || elbowOut2d > 0.42 || sideComp > 0.22;
  }
  const forwardWorld = frontComp > Math.max(0.16, sideComp * 2.0);
  if (!forwardWorld) return false;
  return elbowOut2d === null || elbowOut2d < 0.28;
}

/** Detect lifting the unselected arm alone or raising both arms simultaneously. */
export function detectArmSelectionIssue(input: {
  frame: PoseFrame;
  activeSide: Side;
  selectedVisible: boolean;
  selectedArmAngle: number;
  resetAngle: number;
  targetAngle: number;
}): ArmSelectionIssue | null {
  const { frame, activeSide, selectedVisible, selectedArmAngle, resetAngle, targetAngle } = input;
  const imgL = frame.image[11];
  const imgR = frame.image[12];
  const imgHipL = frame.image[23];
  const imgHipR = frame.image[24];
  const torsoHeight2d = imgL && imgR && imgHipL && imgHipR
    ? Math.abs(((imgHipL.y + imgHipR.y) / 2) - ((imgL.y + imgR.y) / 2))
    : 0;
  // When turned sideways to the camera, the far arm overlaps the torso and occludes.
  if (imgL && imgR && Math.abs(imgL.x - imgR.x) < Math.max(0.08, torsoHeight2d * 0.35)) return null;

  const otherSide: Side = activeSide === 'left' ? 'right' : 'left';
  if (!isSelectedArmVisible(frame, otherSide)) return null;

  const activeElbowImg = frame.image[activeSide === 'left' ? 13 : 14];
  const otherElbowImg = frame.image[otherSide === 'left' ? 13 : 14];
  if (
    activeElbowImg && otherElbowImg &&
    Math.hypot(otherElbowImg.x - activeElbowImg.x, otherElbowImg.y - activeElbowImg.y) < 0.06
  ) {
    return null;
  }

  const otherArmAngle = measureWorldArmAngle(frame, otherSide);
  const wrongHandThreshold = Math.max(50, Math.round(targetAngle * 0.9));
  if (otherArmAngle === null || otherArmAngle < wrongHandThreshold) return null;

  const restingCutoff = Math.max(resetAngle + 5, 24);
  const effectiveSelectedAngle = selectedVisible ? selectedArmAngle : measureWorldArmAngle(frame, activeSide);
  if (effectiveSelectedAngle === null) return null;

  if (effectiveSelectedAngle > restingCutoff) {
    return activeSide === 'left' ? 'both_for_left' : 'both_for_right';
  }
  return otherSide === 'left' ? 'left_for_right' : 'right_for_left';
}

/** Keep Movement quality UI aligned with rule-based blocks and clean low-ROM reps. */
export function resolveDisplayModelLabel(
  rep: RepEvent,
  predictedLabel: string,
  preset: Thresholds,
): string {
  if (!rep.valid) {
    if (rep.reasons.includes('lean') && rep.reasons.includes('shrug')) return 'combined';
    if (rep.reasons.includes('shrug')) return 'shrug';
    if (rep.reasons.includes('lean') || rep.reasons.includes('forward')) return 'lean';
  }
  const cleanWithinYellow =
    rep.valid
    && predictedLabel !== 'clean'
    && rep.peakLean < preset.leanYellow
    && rep.peakShrug < preset.shrugYellow
    && (preset.torsoYellow === 0 || rep.minTorso > preset.torsoYellow);
  return cleanWithinYellow ? 'clean' : predictedLabel;
}
