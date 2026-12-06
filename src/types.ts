export type Mode = 'stroke' | 'frozen' | 'gym';
export type Exercise = 'front_raise' | 'side_raise';
export type Light = 'green' | 'yellow' | 'red';
export type Side = 'left' | 'right';
export type Reason = 'lean' | 'shrug' | 'forward';

export interface Landmark { x: number; y: number; z: number; visibility: number }
export interface PoseFrame { image: Landmark[]; world: Landmark[]; t: number }
export interface Calibration {
  shoulderWidth: number; torsoLen: number; trunkAngle0: number;
  shoulderTilt0: number; earShoulder0: number; side: Side; ok: boolean;
}
export interface FrameFeatures {
  t: number; trunkLean: number; shoulderTilt: number; shrugPct: number;
  torsoRatio: number; armAngle: number; visible: boolean; hipsFallback: boolean;
}
export interface Thresholds {
  leanYellow: number; leanRed: number; shrugYellow: number; shrugRed: number;
  torsoYellow: number; torsoRed: number; targetAngle: number; resetAngle: number;
}
export interface RepEvent {
  index: number; t: number; valid: boolean; reasons: Reason[];
  peakArm: number; peakLean: number; peakShrug: number; minTorso: number;
  durationMs: number; riseSpeed: number; mlLabel?: string;
}
export type MessageKey = 'good_form' | 'keep_shoulders_down' | 'lean_left' |
  'lean_right' | 'straighten_back' | 'lift_higher' | 'rep_counted' |
  'rep_blocked' | 'move_into_view';
export interface SessionSummary {
  id: string; startedAt: number; mode: Mode; exercise: Exercise;
  lang: 'en' | 'ta'; reps: RepEvent[]; trueReps: number; blockedReps: number;
  formScore: number; maxPainFreeAngle: number;
}
