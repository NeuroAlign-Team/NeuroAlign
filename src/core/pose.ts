import { FilesetResolver, PoseLandmarker } from '@mediapipe/tasks-vision';
import type { PoseFrame } from '../types';
import { rememberFrameDimensions } from './frameContext';

const WASM_PATH = '/wasm';
const MODEL_PATH = '/models/pose_landmarker_lite.task';

let wasmFileset: ReturnType<typeof FilesetResolver.forVisionTasks> | undefined;

function toLandmark(value: { x: number; y: number; z: number; visibility?: number }) {
  return {
    x: value.x,
    y: value.y,
    z: value.z,
    visibility: value.visibility ?? 0,
  };
}

export async function createPose(): Promise<{
  detect(video: HTMLVideoElement, tMs: number): PoseFrame | null;
  close(): void;
}> {
  wasmFileset ??= FilesetResolver.forVisionTasks(WASM_PATH).catch((error: unknown) => {
    wasmFileset = undefined;
    throw error;
  });
  const fileset = await wasmFileset;

  const options = (delegate: 'GPU' | 'CPU') => ({
    baseOptions: { modelAssetPath: MODEL_PATH, delegate },
    runningMode: 'VIDEO' as const,
    numPoses: 1,
    minPoseDetectionConfidence: 0.5,
    minPosePresenceConfidence: 0.5,
    minTrackingConfidence: 0.5,
    outputSegmentationMasks: false,
  });

  let landmarker: PoseLandmarker;
  try {
    landmarker = await PoseLandmarker.createFromOptions(fileset, options('GPU'));
  } catch {
    // Keep the local demo usable on browsers or laptops without a working GPU delegate.
    landmarker = await PoseLandmarker.createFromOptions(fileset, options('CPU'));
  }

  let lastTimestamp = Number.NEGATIVE_INFINITY;
  return {
    detect(video, tMs) {
      if (video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA || video.videoWidth === 0 || video.videoHeight === 0) {
        return null;
      }

      const requestedTimestamp = Number.isFinite(tMs) ? tMs : performance.now();
      const timestamp = Math.max(requestedTimestamp, lastTimestamp + 1);
      lastTimestamp = timestamp;

      try {
        const result = landmarker.detectForVideo(video, timestamp);
        const image = result.landmarks[0];
        const world = result.worldLandmarks[0];
        if (!image || !world || image.length === 0 || world.length === 0) return null;

        const frame: PoseFrame = {
          image: image.map(toLandmark),
          world: world.map(toLandmark),
          t: timestamp,
        };
        rememberFrameDimensions(frame, video.videoWidth, video.videoHeight);
        return frame;
      } catch {
        return null;
      }
    },
    close() {
      landmarker.close();
    },
  };
}
