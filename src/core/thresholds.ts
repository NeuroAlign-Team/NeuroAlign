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
    // Provisional posture and shrug bounds aligned with webcam measurement sensitivity.
    front_raise: preset(8, 12, 7, 11, 0.94, 0.9, 60),
    side_raise: preset(8, 12, 7, 11, 0.94, 0.9, 60),
  },
  frozen: {
    front_raise: preset(6, 10, 6, 10, 0.95, 0.91, 70),
    side_raise: preset(6, 10, 6, 10, 0.95, 0.91, 70),
  },
  gym: {
    front_raise: preset(4, 7, 5, 8, 0.96, 0.93, 90),
    side_raise: preset(4, 7, 5, 8, 0.96, 0.93, 90),
  },
};
