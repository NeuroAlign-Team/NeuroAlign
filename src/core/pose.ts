import { FilesetResolver, PoseLandmarker } from '@mediapipe/tasks-vision';
import type { PoseFrame } from '../types';
import { rememberFrameDimensions } from './frameContext';

const WASM_PATH = '/wasm';
const MODEL_PATH = '/models/pose_landmarker_lite.task';

let wasmFileset: ReturnType<typeof FilesetResolver.forVisionTasks> | undefined;

type RawLandmark = { x: number; y: number; z: number; visibility?: number };

function toLandmark(value: RawLandmark) {
  return {
    x: value.x,
    y: value.y,
    z: value.z,
    visibility: value.visibility ?? 0,
  };
}

/** Pick the primary foreground patient when multiple people appear in frame. */
export function selectPrimaryPoseIndex(
  poses: RawLandmark[][],
  previousCenter?: { x: number; y: number; span: number },
): number {
  if (poses.length <= 1) return 0;
  let bestIndex = 0;
  let bestScore = Number.NEGATIVE_INFINITY;
  for (let i = 0; i < poses.length; i++) {
    const pose = poses[i];
    const lShoulder = pose[11];
    const rShoulder = pose[12];
    if (!lShoulder || !rShoulder) continue;
    const vis = Math.min(lShoulder.visibility ?? 0, rShoulder.visibility ?? 0);
    const span = Math.hypot(lShoulder.x - rShoulder.x, lShoulder.y - rShoulder.y);
    const cx = (lShoulder.x + rShoulder.x) / 2;
    const cy = (lShoulder.y + rShoulder.y) / 2;
    let score = span * 4 + vis;
    if (previousCenter) {
      const dist = Math.hypot(cx - previousCenter.x, cy - previousCenter.y);
      score -= dist * 1.5;
    }
    if (score > bestScore) {
      bestScore = score;
      bestIndex = i;
    }
  }
  return bestIndex;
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
    numPoses: 2,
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
  let previousCenter: { x: number; y: number; span: number } | undefined;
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
        if (!result.landmarks.length || !result.worldLandmarks.length) return null;
        const idx = selectPrimaryPoseIndex(result.landmarks, previousCenter);
        const image = result.landmarks[idx];
        const world = result.worldLandmarks[idx];
        if (!image || !world || image.length === 0 || world.length === 0) return null;

        const lS = image[11];
        const rS = image[12];
        if (lS && rS && (lS.visibility ?? 0) >= 0.4 && (rS.visibility ?? 0) >= 0.4) {
          previousCenter = {
            x: (lS.x + rS.x) / 2,
            y: (lS.y + rS.y) / 2,
            span: Math.hypot(lS.x - rS.x, lS.y - rS.y),
          };
        }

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
