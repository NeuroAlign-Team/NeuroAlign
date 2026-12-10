# Deploy NeuroAlign to Vercel

## Create the project

1. Import the NeuroAlign GitHub repository into Vercel and select the `main` branch.
2. Keep the detected Vite settings: `npm run build` and `dist`.
3. Add these environment variables to Preview and Production:
   - `VITE_SUPABASE_URL` — the Supabase project URL.
   - `VITE_SUPABASE_ANON_KEY` — the Supabase publishable/anon key. This key is intended for browser use; never use a service-role key here.
4. Deploy. `vercel.json` routes client-side page requests back to the app, while static model, camera, and audio assets remain served from `public`.

## Supabase auth settings

After Vercel gives the project a domain, add that HTTPS domain to Supabase Authentication's site URL and allowed redirect URLs. Keep `http://localhost:5173` in the allowed list for local development. For a custom domain, add that domain too.

## Before sharing the deployment

- Confirm both environment variables are configured for the deployment environment and redeploy after changing them.
- Sign in, save a profile, complete a camera session, and open History and Report on the deployed HTTPS site.
- This repository currently has no `public/audio/en` or `public/audio/ta` recordings. Cues therefore depend on a supported browser speech voice; Tamil playback is not guaranteed on every device. Check Tamil audio on the target browsers or add reviewed Tamil recordings before promising consistent Tamil voice guidance.
- Check camera permission and Tamil audio on a real supported browser/device. Local builds cannot verify those hardware and browser permissions.
- Never commit `.env.local`, passwords, Supabase service-role keys, or other server secrets. The repository's `.gitignore` excludes local environment files.
