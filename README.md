# NeuroAlign

NeuroAlign is a camera-based training aid for seated and standing arm-raise practice. It records numeric session progress and estimates movement quality from completed repetitions. Camera processing runs in the browser. NeuroAlign is not a medical device and does not diagnose, prescribe, or replace clinician guidance.

## Local setup

```sh
npm ci
```

Copy `.env.example` to `.env.local` and set `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` from the Supabase project. Use only the public anon/publishable key in the browser; never put a service-role key in a `VITE_` variable. Then run:

```sh
npm run dev
```

The camera requires `localhost` or HTTPS. Follow [Supabase setup](SUPABASE_SETUP.md) for database and authentication configuration, and [Vercel deployment](VERCEL_DEPLOYMENT.md) to publish the Vite app.

## Build

```sh
npm run build
```

The movement-quality label appears after a completed repetition of the selected exercise. Rep counting and form guidance come from the separate movement rules. See [the build playbook](docs/PLAYBOOK.md) for the team data contracts and implementation details.
