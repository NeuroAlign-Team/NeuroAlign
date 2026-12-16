import type { Calibration, Landmark, PoseFrame } from '../types';

export interface FrameDimensions {
  width: number;
  height: number;
}

export interface CalibrationMeta {
  earAngle0: number;
  calibratedWithHips: boolean;
  trunkPitch0?: number;
  earVertical0?: number;
  earPerTorso0?: number;
  otherEarShoulder0?: number;
  otherEarVertical0?: number;
  worldEarVert0?: number;
  worldHike0?: number;
  restingArmAngle0?: number;
}

const dimensionsByFrame = new WeakMap<PoseFrame, FrameDimensions>();
const metaByCalibration = new WeakMap<Calibration, CalibrationMeta>();

export function rememberCalibrationMeta(
  cal: Calibration,
  meta: CalibrationMeta,
): void {
  metaByCalibration.set(cal, meta);
}

export function getCalibrationMeta(cal: Calibration): CalibrationMeta | undefined {
  return metaByCalibration.get(cal);
}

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
