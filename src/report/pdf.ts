import type { SessionSummary } from '../types';

export function buildReport(_s: SessionSummary): Blob {
  return new Blob([], { type: 'application/pdf' });
}
