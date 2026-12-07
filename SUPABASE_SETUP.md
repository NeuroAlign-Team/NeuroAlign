# Supabase setup for NeuroAlign

The project URL and public anon key are read from `.env.local`. That file is ignored by Git. Do not add a `service_role` key to the website or commit it.

For a deployed site, also add `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` under the hosting provider's environment settings (for example, Vercel → Project Settings → Environment Variables), then redeploy.

## 1. Create the tables and privacy rules

In the Supabase project, open **SQL Editor**, create a query, paste the contents of `supabase/migrations/20261207000100_neuroalign_sessions.sql`, and run it. The migration creates a session table where signed-in users can access only their own rows, plus a patient-free health-check row.

## 2. Allow email sign-in links

In Supabase, open **Authentication → URL Configuration**. Set the Site URL to the deployed website URL. Add `http://localhost:5173` and the deployed website URL to the allowed redirect URLs. Add any Vercel preview URL patterns used by the team.

The app uses an email address and password. To let new users start immediately without a confirmation email, open **Authentication → Sign In / Providers → Email**, keep email sign-ups enabled, and turn **Confirm email** off. With confirmation off, Supabase confirms the address automatically and the app signs the user in after account creation. This does not prove that the user owns the email address. Password reset still requires email delivery.

The current exercise screen still uses simulated measurements. Do not treat its session results as real patient records. The online session table and storage functions are prepared, but real session syncing should be connected after the camera pipeline replaces the simulation.

## 3. Enable the scheduled health check

After this branch is merged into the repository's default branch, open **Settings → Secrets and variables → Actions** in GitHub and add:

- `SUPABASE_URL` — the project URL
- `SUPABASE_ANON_KEY` — the public anon key

The workflow runs a read-only request against `app_health` every 8 hours. It does not touch patient records. Supabase says API activity may help avoid inactivity pausing, but this does not guarantee that a Free project will stay active. A paid plan is the supported way to guarantee no inactivity pause.

You can run the check locally with Node by setting `SUPABASE_URL` and `SUPABASE_ANON_KEY`, then running `node scripts/supabase-keepalive.mjs`.
