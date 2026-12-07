import type { SessionSummary } from '../types';
import { supabase } from '../lib/supabase';

type SessionRow = {
  id: string;
  user_id: string;
  started_at: string;
  mode: SessionSummary['mode'];
  exercise: SessionSummary['exercise'];
  lang: SessionSummary['lang'];
  reps: SessionSummary['reps'];
  true_reps: number;
  blocked_reps: number;
  form_score: number;
  max_pain_free_angle: number;
};

function requireSupabase() {
  if (!supabase) throw new Error('Supabase is not configured. Add the project URL and public anon key.');
  return supabase;
}

export async function saveSession(session: SessionSummary): Promise<void> {
  const client = requireSupabase();
  const { data, error: userError } = await client.auth.getUser();
  if (userError) throw userError;
  if (!data.user) throw new Error('Sign in before saving a session.');

  const row: SessionRow = {
    id: session.id,
    user_id: data.user.id,
    started_at: new Date(session.startedAt).toISOString(),
    mode: session.mode,
    exercise: session.exercise,
    lang: session.lang,
    reps: session.reps,
    true_reps: session.trueReps,
    blocked_reps: session.blockedReps,
    form_score: session.formScore,
    max_pain_free_angle: session.maxPainFreeAngle,
  };

  const { error } = await client.from('session_summaries').upsert(row);
  if (error) throw error;
}

export async function listSessions(): Promise<SessionSummary[]> {
  const client = requireSupabase();
  const { data: auth, error: userError } = await client.auth.getUser();
  if (userError) throw userError;
  if (!auth.user) return [];

  const { data, error } = await client
    .from('session_summaries')
    .select('id, started_at, mode, exercise, lang, reps, true_reps, blocked_reps, form_score, max_pain_free_angle')
    .order('started_at', { ascending: false })
    .limit(100);
  if (error) throw error;

  return (data as Omit<SessionRow, 'user_id'>[]).map((row) => ({
    id: row.id,
    startedAt: Date.parse(row.started_at),
    mode: row.mode,
    exercise: row.exercise,
    lang: row.lang,
    reps: row.reps,
    trueReps: row.true_reps,
    blockedReps: row.blocked_reps,
    formScore: row.form_score,
    maxPainFreeAngle: row.max_pain_free_angle,
  }));
}
