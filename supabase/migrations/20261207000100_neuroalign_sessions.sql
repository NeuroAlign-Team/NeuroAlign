-- NeuroAlign stores numeric session summaries only. Camera video is never uploaded.

create table if not exists public.session_summaries (
  id uuid primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  started_at timestamptz not null,
  mode text not null check (mode in ('stroke', 'frozen', 'gym')),
  exercise text not null check (exercise in ('front_raise', 'side_raise')),
  lang text not null check (lang in ('en', 'ta')),
  reps jsonb not null default '[]'::jsonb check (jsonb_typeof(reps) = 'array'),
  true_reps integer not null default 0 check (true_reps >= 0),
  blocked_reps integer not null default 0 check (blocked_reps >= 0),
  form_score integer not null default 0 check (form_score between 0 and 100),
  max_pain_free_angle integer not null default 0 check (max_pain_free_angle between 0 and 180),
  created_at timestamptz not null default now()
);

create index if not exists session_summaries_user_started_idx
  on public.session_summaries (user_id, started_at desc);

alter table public.session_summaries enable row level security;
revoke all on table public.session_summaries from anon, authenticated;
grant select, insert, update, delete on table public.session_summaries to authenticated;

drop policy if exists "Patients can read their own sessions" on public.session_summaries;
create policy "Patients can read their own sessions"
  on public.session_summaries for select to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "Patients can add their own sessions" on public.session_summaries;
create policy "Patients can add their own sessions"
  on public.session_summaries for insert to authenticated
  with check ((select auth.uid()) = user_id);

drop policy if exists "Patients can update their own sessions" on public.session_summaries;
create policy "Patients can update their own sessions"
  on public.session_summaries for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

drop policy if exists "Patients can delete their own sessions" on public.session_summaries;
create policy "Patients can delete their own sessions"
  on public.session_summaries for delete to authenticated
  using ((select auth.uid()) = user_id);

-- This contains no patient data. It is only used for a low-frequency read-only health check.
create table if not exists public.app_health (
  id integer primary key check (id = 1),
  ok boolean not null default true
);

insert into public.app_health (id, ok) values (1, true)
on conflict (id) do update set ok = excluded.ok;

alter table public.app_health enable row level security;
revoke all on table public.app_health from anon, authenticated;
grant select on table public.app_health to anon, authenticated;

drop policy if exists "Anyone can read app health status" on public.app_health;
create policy "Anyone can read app health status"
  on public.app_health for select to anon, authenticated
  using (id = 1);
