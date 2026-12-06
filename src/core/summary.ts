import type { RepEvent } from '../types';

export function summarizeReps(reps: RepEvent[]) {
  const trueReps = reps.filter((rep) => rep.valid === true).length;
  const blockedReps = reps.filter((rep) => rep.valid === false).length;
  const formScore = Math.round(100 * trueReps / Math.max(1, trueReps + blockedReps));
  const maxPainFreeAngle = Math.round(Math.max(0, ...reps
    .filter((rep) => rep.valid)
    .map((rep) => rep.peakArm)));

  return { trueReps, blockedReps, formScore, maxPainFreeAngle };
}
