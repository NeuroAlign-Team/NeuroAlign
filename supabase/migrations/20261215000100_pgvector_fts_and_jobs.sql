-- Add Postgres Full-Text Search, pgvector kinematic similarity, and async report jobs.

create extension if not exists vector;

alter table public.session_summaries
  add column if not exists search_text text not null default '',
  add column if not exists kinematic_vector jsonb not null default '[]'::jsonb,
  add column if not exists kinematic_embedding vector(8);

create index if not exists session_summaries_fts_idx
  on public.session_summaries using gin (to_tsvector('english', search_text));

create index if not exists session_summaries_vector_idx
  on public.session_summaries using hnsw (kinematic_embedding vector_cosine_ops);

create table if not exists public.report_jobs (
  job_id text primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  kind text not null check (kind in ('session', 'progress')),
  status text not null check (status in ('queued', 'processing', 'completed', 'failed')),
  filename text,
  payload_json jsonb not null default '{}'::jsonb,
  pdf_bytes bytea,
  error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists report_jobs_user_created_idx
  on public.report_jobs (user_id, created_at desc);

alter table public.report_jobs enable row level security;
revoke all on table public.report_jobs from anon, authenticated;
grant select, insert, update, delete on table public.report_jobs to authenticated;

drop policy if exists "Patients can read their own report jobs" on public.report_jobs;
create policy "Patients can read their own report jobs"
  on public.report_jobs for select to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "Patients can queue their own report jobs" on public.report_jobs;
create policy "Patients can queue their own report jobs"
  on public.report_jobs for insert to authenticated
  with check ((select auth.uid()) = user_id);

drop policy if exists "Patients can update their own report jobs" on public.report_jobs;
create policy "Patients can update their own report jobs"
  on public.report_jobs for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);
