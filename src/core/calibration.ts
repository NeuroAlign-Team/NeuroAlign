import type { Calibration, PoseFrame, Side } from '../types';

export class Calibrator {
  push(_f: PoseFrame, _side: Side): { progress: number; done: boolean; cal?: Calibration } {
    return { progress: 0, done: false };
  }
}
