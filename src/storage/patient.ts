import { apiClient, BackendUnavailableError } from '../lib/apiClient';
import { supabase } from '../lib/supabase';

export type PatientCondition = 'stroke' | 'frozen' | 'fracture' | 'general';
export type PatientReach = 'none' | 'waist' | 'chest' | 'shoulder' | 'above';

export interface PatientProfile {
  condition: PatientCondition;
  side: 'left' | 'right';
  painToday: number;
  reach: PatientReach;
  seated: boolean;
  therapistRestriction: boolean;
  clinicianCleared: boolean;
  redFlags: boolean;
  consent: true;
  baselineAngle: number;
  baselineRecordedAt: number | null;
}

export interface SessionCheckin {
  sessionId: string;
  side: 'left' | 'right';
  seated: boolean;
  painAfter: number;
  difficulty: number;
  createdAt: number;
}

const conditions: PatientCondition[] = ['stroke', 'frozen', 'fracture', 'general'];
const reaches: PatientReach[] = ['none', 'waist', 'chest', 'shoulder', 'above'];

async function requireUser() {
  const client = supabase;
  if (!client) throw new Error('Account storage is not configured.');
  const { data, error } = await client.auth.getSession();
  if (error) throw error;
  const user = data.session?.user;
  if (!user) throw new Error('Sign in before saving patient information.');
  return { client, userId: user.id };
}

export async function loadPatientProfile(): Promise<PatientProfile | null> {
  try {
    return await apiClient.fetchProfile();
  } catch (error) {
    if (!(error instanceof BackendUnavailableError)) throw error;
  }

  const { client, userId } = await requireUser();
  const { data, error } = await client.from('patient_profiles').select('*').eq('user_id', userId).maybeSingle();
  if (error) throw error;
  if (!data) return null;

  const condition = conditions[data.condition_code - 1];
  const reach = reaches[data.reach_band];
  if (!condition || !reach) throw new Error('Saved patient information is invalid.');
  return {
    condition,
    side: data.side_code === 0 ? 'left' : 'right',
    painToday: data.pain_today,
    reach,
    seated: data.seated,
    therapistRestriction: data.therapist_restriction,
    clinicianCleared: data.clinician_cleared,
    redFlags: data.red_flags,
    consent: true,
    baselineAngle: data.baseline_angle,
    baselineRecordedAt: data.baseline_recorded_at ? Date.parse(data.baseline_recorded_at) : null,
  };
}

export async function savePatientProfile(profile: PatientProfile): Promise<void> {
  try {
    await apiClient.saveProfile(profile);
    return;
  } catch (error) {
    if (!(error instanceof BackendUnavailableError)) throw error;
  }

  const { client, userId } = await requireUser();
  const { error } = await client.from('patient_profiles').upsert({
    user_id: userId,
    condition_code: conditions.indexOf(profile.condition) + 1,
    side_code: profile.side === 'left' ? 0 : 1,
    pain_today: profile.painToday,
    reach_band: reaches.indexOf(profile.reach),
    seated: profile.seated,
    therapist_restriction: profile.therapistRestriction,
    clinician_cleared: profile.clinicianCleared,
    red_flags: profile.redFlags,
    consent: profile.consent,
    baseline_angle: profile.baselineAngle,
    baseline_recorded_at: profile.baselineRecordedAt ? new Date(profile.baselineRecordedAt).toISOString() : null,
    updated_at: new Date().toISOString(),
  }, { onConflict: 'user_id' });
  if (error) throw error;
}

export async function saveSessionCheckin(checkin: Omit<SessionCheckin, 'createdAt'>): Promise<void> {
  try {
    await apiClient.saveCheckin(checkin);
    return;
  } catch (error) {
    if (!(error instanceof BackendUnavailableError)) throw error;
  }

  const { client, userId } = await requireUser();
  const { error } = await client.from('session_checkins').upsert({
    session_id: checkin.sessionId,
    user_id: userId,
    side_code: checkin.side === 'left' ? 0 : 1,
    seated: checkin.seated,
    pain_after: checkin.painAfter,
    difficulty: checkin.difficulty,
  }, { onConflict: 'session_id' });
  if (error) throw error;
}

export async function listSessionCheckins(): Promise<SessionCheckin[]> {
  try {
    return await apiClient.fetchCheckins();
  } catch (error) {
    if (!(error instanceof BackendUnavailableError)) throw error;
  }

  const { client, userId } = await requireUser();
  const { data, error } = await client.from('session_checkins')
    .select('session_id, side_code, seated, pain_after, difficulty, created_at')
    .eq('user_id', userId)
    .order('created_at', { ascending: false })
    .limit(100);
  if (error) throw error;
  return (data ?? []).map((row) => ({
    sessionId: row.session_id,
    side: row.side_code === 0 ? 'left' : 'right',
    seated: row.seated,
    painAfter: row.pain_after,
    difficulty: row.difficulty,
    createdAt: Date.parse(row.created_at),
  }));
}
