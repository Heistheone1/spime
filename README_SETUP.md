# SPIME Setup & Deployment Guide

## 1. Running Out-of-the-Box
SPIME ships with an Express + Node SQLite (`node:sqlite`) + WebSocket (`ws`) + WebRTC signaling backend in `server.ts` so every messaging, lifetime-save, disappearing-timer, media upload, voice note, and call feature works immediately without external cloud keys.

Demo credentials seeded on first boot:
- Standard/Admin Demo Account: `alex@spime.app` / `SpimeDemo!2026`
- Secondary Contact Accounts: `maya@spime.app`, `marcus@spime.app`, `nadia@spime.app`, `sora@spime.app` (`SpimeDemo!2026`)
- Dedicated Trust & Safety Admin: `admin@spime.app` (`SpimeAdmin!2026`)

## 2. Connecting External Supabase (PostgreSQL + Auth + Storage + Edge Functions)
1. Create a Supabase project and run the schema migration:
   - Apply `/supabase/migrations/0001_initial_schema.sql` using `supabase db push` or the Supabase SQL Editor.
2. Create a private storage bucket named `spime-private-media`.
3. Deploy the Edge Functions in `/supabase/functions/`:
   - `supabase functions deploy livekit-token`
   - `supabase functions deploy expire-messages` (and schedule it via `pg_cron` every minute).
4. Set environment variables in `.env` (or AI Studio Secrets):
   - `SUPABASE_URL`
   - `SUPABASE_PUBLISHABLE_KEY`
   - `SUPABASE_SECRET_KEY` (server-side only; never exposed to browser code)
   - `SUPABASE_JWKS_URL` (server-side JWT verification endpoint)

## 3. Connecting LiveKit SFU Calling
1. Create a LiveKit Cloud project or self-hosted LiveKit server.
2. Configure secrets on the server (never exposed to browser code):
   - `LIVEKIT_URL`
   - `LIVEKIT_API_KEY`
   - `LIVEKIT_API_SECRET`
3. `/api/calls/token` automatically generates signed JWT `AccessToken` credentials using `livekit-server-sdk` when these variables are present, and `CallOverlay` connects via `livekit-client`. When omitted, calls use the built-in WebRTC peer-signaling fallback over `/ws`.

## 4. Production Deployment
```bash
npm run build
NODE_ENV=production npm start
```
