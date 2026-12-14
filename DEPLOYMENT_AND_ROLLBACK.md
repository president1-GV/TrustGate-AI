# TRUSTGATE AI — Production Deployment, DNS Recovery & Rollback Guide

## Architecture Summary

- **Frontend**: Static React 18 / TypeScript / Vite 6 SPA built into `dist/` (Tailwind CSS `3.4.17`).
- **Sole Authoritative Backend**: Supabase project `https://alpqjoebpzvllhjfbfqo.supabase.co` (GoTrue Auth, PostgreSQL 17 + RLS, Private Storage buckets `screening-documents` and `reports`, Edge Functions `admin-member-access`, `create-screening-case`, and `generate-report`, plus Realtime).
- **Browser Environment Variables (Public Only)**:
  - `VITE_SUPABASE_URL=https://alpqjoebpzvllhjfbfqo.supabase.co`
  - `VITE_SUPABASE_ANON_KEY=<publishable_or_anon_key>`
  - Never expose `SUPABASE_SERVICE_ROLE_KEY` or `sb_secret_*` in `VITE_*` variables or frontend code.

## Restoring Hosting & DNS (`i8yy29ec.insforge.site`)

Authoritative DNS diagnostics show the parent domain `insforge.site` currently fails delegation on `ns1.vercel-dns.com` / `ns2.vercel-dns.com` with RFC `SERVFAIL` (`Status: 2`) / `REFUSED`, and the local InsForge CLI session reports an invalid/expired API key.

1. **If restoring on InsForge**:
   - Ensure the upstream `insforge.site` DNS delegation / zone on Vercel DNS is active.
   - Generate a valid user API key in the InsForge dashboard and authenticate cleanly (`npx @insforge/cli login --user-api-key <key>`).
   - Deploy `dist/` (or connect the GitHub repository) and confirm `nslookup i8yy29ec.insforge.site 8.8.8.8` returns an active A/CNAME record and HTTPS 200.
2. **If hosting on an approved static/edge platform (Vercel / Cloudflare Pages / Container Nginx)**:
   - Use the existing SPA rewrite and security header configurations:
     - [vercel.json](vercel.json) / [public/vercel.json](public/vercel.json)
     - [Dockerfile](Dockerfile) + [nginx.conf](nginx.conf)
   - Configure `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` in the hosting environment before running `npm ci && npm run build`.
   - Update Supabase **Authentication -> URL Configuration** (`Site URL` and exact allowed `Redirect URLs` including `/reset-password` and `/login`). No wildcard redirects.

## Controlled Release Pipeline

Use [.github/workflows/release.yml](.github/workflows/release.yml) via **Actions -> TRUSTGATE AI — Controlled Production Release -> Run workflow**.
It enforces:
1. `npm ci` + `npx tsc -b --pretty false` + `npx vitest run` + `npm run security:check` + `npm run build`
2. Bundle secret verification (rejecting `sb_secret_*` / `ik_*`)
3. `environment: production` manual approval before deployment or smoke verification.

## Post-Deploy Smoke Verification

Verify directly against the live URL:
1. Direct HTTP 200 + SPA fallback on `/`, `/datasets`, `/login`, `/register`, `/screening`, `/cases`, `/reports`, `/admin`.
2. Zero console CSP errors (HTTP response headers carry `frame-ancestors 'none'` and `X-Frame-Options: DENY`).
3. Sign up / sign in via Supabase Auth, confirm session persists across browser reload, and confirm unauthenticated requests to protected routes redirect cleanly.
4. Run screening on an authorized test image, click **Save Case & Open Review**, confirm real PostgreSQL persistence, automatic navigation to `/cases/:id`, and accessible report in `/reports`.

## Rollback Procedure

1. **Frontend Rollback**:
   - Re-deploy the previous verified GitHub Actions artifact (`trustgate-dist-<commit_sha>`) or previous Git commit on your hosting provider dashboard (`git checkout <previous_sha>` / instant rollback in Vercel or Cloudflare Pages).
2. **Edge Function Rollback**:
   - Check out the previous verified commit tag and redeploy the three functions via `supabase functions deploy admin-member-access create-screening-case generate-report`.
3. **Database Rollback**:
   - Always test forward-fix migrations first. Never disable RLS (`ALTER TABLE ... DISABLE ROW LEVEL SECURITY`) or replace policies with `USING (true)` as a rollback shortcut. Restore from Supabase Point-in-Time / daily backup if schema data recovery is required.
