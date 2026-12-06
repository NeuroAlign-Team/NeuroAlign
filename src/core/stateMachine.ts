import type { FrameFeatures, Light, MessageKey, RepEvent, Thresholds } from '../types';

export class RepTracker {
  constructor(_th: Thresholds, _onRep: (r: RepEvent) => void) {}

  update(_f: FrameFeatures): { light: Light; phase: string; message?: MessageKey } {
    return { light: 'green', phase: 'IDLE' };
  }
}
