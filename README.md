# Videotool

Browser-based football video analysis: upload short match clips, follow players automatically, link them with lines that move along, draw lines/arrows/circles/labels, add caption markers, split a clip and leave sections out, and export the annotated video or a single section.

Originally generated with Bolt.new.

## Stack

- React 18 + Vite + TypeScript + Tailwind
- Supabase for auth, database (`clips`, `projects`) and private clip storage — schema in `supabase/migrations/`
- MediaPipe Tasks Vision (EfficientDet Lite0) for in-browser person detection; model and wasm are served from `public/`

## Run locally

```bash
cp .env.example .env   # fill in your Supabase URL and anon key
npm install
npm run dev
```

Checks: `npm run typecheck`, `npm run lint`, `npm run build`.

## Deploy (Netlify)

`netlify.toml` holds the build settings. In Netlify: **Add new site → Import from Git → this repo**, then add `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` under **Site configuration → Environment variables** and redeploy. In Supabase, set **Authentication → URL Configuration → Site URL** to the Netlify URL so sign-up confirmation links point to the live site.

## Claude artifact

`npm run build:artifact` builds `dist-artifact/`, a version that runs as a claude.ai artifact without Supabase. It uses the same screens; `src/artifact/` replaces the storage, download and model-loading modules. MP4 and WebM videos up to 32 MB are saved with the artifact, larger ones and MOV files stay in the browser (IndexedDB). Analyses are saved in the viewer's private part of the artifact's database. Publish every file in `dist-artifact/` and declare the `db`, `user`, `downloads`, `assets` and `desktop` capabilities. `desktop` only gives the app its own icon when it is installed from the Claude desktop app.
