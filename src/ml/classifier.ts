import type { RepEvent } from '../types';

export function predictRep(_r: RepEvent): { label: string; probs: Record<string, number> } {
  return { label: 'unknown', probs: {} };
}
