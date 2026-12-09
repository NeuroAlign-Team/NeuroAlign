-- Patient-entered numeric intake and session check-ins; no free-text health data or video.
create table if not exists public.patient_profiles (
  user_id uuid primary key references auth.users (id) on delete cascade,
  condition_code smallint not null check (condition_code between 1 and 4),
  side_code smallint not null check (side_code in (0, 1)),
  pain_today smallint not null check (pain_today between 0 and 10),
  reach_band smallint not null check (reach_band between 0 and 4),
  seated boolean not null default true,
  therapist_restriction boolean not null default false,
  clinician_cleared boolean not null default false,
  red_flags boolean not null default false,
  consent boolean not null default false check (consent),
  baseline_angle smallint not null default 0 check (baseline_angle between 0 and 180),
  baseline_recorded_at timestamptz,
  updated_at timestamptz not null default now()
);

alter table public.patient_profiles enable row level security;
revoke all on table public.patient_profiles from anon, authenticated;
grant select, insert, update on table public.patient_profiles to authenticated;

drop policy if exists "Patients can read their own profile" on public.patient_profiles;
create policy "Patients can read their own profile"
  on public.patient_profiles for select to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "Patients can add their own profile" on public.patient_profiles;
create policy "Patients can add their own profile"
  on public.patient_profiles for insert to authenticated
  with check ((select auth.uid()) = user_id);

drop policy if exists "Patients can update their own profile" on public.patient_profiles;
create policy "Patients can update their own profile"
  on public.patient_profiles for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

create table if not exists public.session_checkins (
  session_id uuid primary key references public.session_summaries (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  side_code smallint not null check (side_code in (0, 1)),
  seated boolean not null default true,
  pain_after smallint not null check (pain_after between 0 and 10),
  difficulty smallint not null check (difficulty between 0 and 4),
  created_at timestamptz not null default now()
);

create index if not exists session_checkins_user_created_idx
  on public.session_checkins (user_id, created_at desc);

alter table public.session_checkins enable row level security;
revoke all on table public.session_checkins from anon, authenticated;
grant select, insert, update on table public.session_checkins to authenticated;

drop policy if exists "Patients can read their own check-ins" on public.session_checkins;
create policy "Patients can read their own check-ins"
  on public.session_checkins for select to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "Patients can add their own check-ins" on public.session_checkins;
create policy "Patients can add their own check-ins"
  on public.session_checkins for insert to authenticated
  with check (
    (select auth.uid()) = user_id
    and exists (
      select 1 from public.session_summaries s
      where s.id = session_id and s.user_id = (select auth.uid())
    )
  );

drop policy if exists "Patients can update their own check-ins" on public.session_checkins;
create policy "Patients can update their own check-ins"
  on public.session_checkins for update to authenticated
  using ((select auth.uid()) = user_id)
  with check (
    (select auth.uid()) = user_id
    and exists (
      select 1 from public.session_summaries s
      where s.id = session_id and s.user_id = (select auth.uid())
    )
  );
