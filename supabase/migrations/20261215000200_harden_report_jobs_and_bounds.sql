-- Harden report_jobs RLS: clients may only read their own jobs; FastAPI API/worker manages mutations.

revoke insert, update, delete on table public.report_jobs from anon, authenticated;
drop policy if exists "Patients can queue their own report jobs" on public.report_jobs;
drop policy if exists "Patients can update their own report jobs" on public.report_jobs;
