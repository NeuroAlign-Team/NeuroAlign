import type { Exercise, Mode, Thresholds } from '../types';

const preset = (
  leanYellow: number,
  leanRed: number,
  shrugYellow: number,
  shrugRed: number,
  targetAngle: number,
): Thresholds => ({
  leanYellow,
  leanRed,
  shrugYellow,
  shrugRed,
  // The playbook defines torsoRatio as a hint but does not give preset limits.
  // Keep this measure inactive until the team agrees on values from data.
  torsoYellow: 0,
  torsoRed: 0,
  targetAngle,
  resetAngle: 20,
});

export const PRESETS: Record<Mode, Record<Exercise, Thresholds>> = {
  stroke: {
    front_raise: preset(6, 10, 8, 14, 60),
    side_raise: preset(6, 10, 8, 14, 60),
  },
  frozen: {
    front_raise: preset(5, 8, 6, 10, 70),
    side_raise: preset(5, 8, 6, 10, 70),
  },
  gym: {
    front_raise: preset(4, 7, 5, 8, 90),
    side_raise: preset(4, 7, 5, 8, 90),
  },
};
