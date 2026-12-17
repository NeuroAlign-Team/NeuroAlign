import type { Exercise, Mode, Thresholds } from '../types';

const preset = (
  leanYellow: number,
  leanRed: number,
  shrugYellow: number,
  shrugRed: number,
  torsoYellow: number,
  torsoRed: number,
  targetAngle: number,
): Thresholds => ({
  leanYellow,
  leanRed,
  shrugYellow,
  shrugRed,
  // Calibrated 3D torso-pitch cosine thresholds (~18–26 deg forward/backward lean).
  torsoYellow,
  torsoRed,
  targetAngle,
  resetAngle: 20,
});

export const PRESETS: Record<Mode, Record<Exercise, Thresholds>> = {
  stroke: {
    // Stroke practice needs extra tolerance for natural scapular movement and pose-estimation drift.
    // Shoulder elevation is coaching-only until it is both pronounced and sustained.
    front_raise: preset(10, 16, 22, 32, 0.82, 0.74, 60),
    side_raise: preset(10, 16, 22, 32, 0.82, 0.74, 60),
  },
  frozen: {
    front_raise: preset(8, 14, 14, 22, 0.84, 0.76, 70),
    side_raise: preset(8, 14, 14, 22, 0.84, 0.76, 70),
  },
  gym: {
    front_raise: preset(6, 10, 12, 19, 0.86, 0.78, 90),
    side_raise: preset(6, 10, 12, 19, 0.86, 0.78, 90),
  },
};
