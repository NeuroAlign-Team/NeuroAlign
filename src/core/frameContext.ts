import type { Landmark, PoseFrame } from '../types';

export interface FrameDimensions {
  width: number;
  height: number;
}

const dimensionsByFrame = new WeakMap<PoseFrame, FrameDimensions>();

export function rememberFrameDimensions(
  frame: PoseFrame,
  width: number,
  height: number,
): void {
  dimensionsByFrame.set(frame, {
    width: Number.isFinite(width) && width > 0 ? width : 1,
    height: Number.isFinite(height) && height > 0 ? height : 1,
  });
}

export function getFrameDimensions(frame: PoseFrame): FrameDimensions {
  return dimensionsByFrame.get(frame) ?? { width: 1, height: 1 };
}

export function imageLandmark(frame: PoseFrame, index: number): Landmark | undefined {
  const landmark = frame.image[index];
  if (!landmark) return undefined;

  const { width, height } = getFrameDimensions(frame);
  return {
    x: landmark.x * width,
    y: landmark.y * height,
    z: landmark.z,
    visibility: landmark.visibility,
  };
}
