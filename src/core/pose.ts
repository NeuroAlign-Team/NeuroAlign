import type { PoseFrame } from '../types';

export async function createPose(): Promise<{
  detect(video: HTMLVideoElement, tMs: number): PoseFrame | null;
}> {
  // Setup stub: load the local MediaPipe assets in the M1 implementation.
  throw new Error('Pose detection is not implemented yet.');
}
