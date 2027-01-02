# Developer setup and operations

This is a proposed runbook; exact scripts must be implemented and verified in R0. Do not claim commands work before running them. Use official version compatibility docs; choose supported Node LTS and pnpm version, record in packageManager/engines and version manager file. Lock dependencies. Avoid global OS changes.

## Verified commands (R0-01/R0-02, 2026-11-19)

Requires Node 26 LTS (`.nvmrc`) and pnpm 12.21.0 (`packageManager`). If pnpm isn't installed, prefix the commands with `npx pnpm@12.21.0` instead of `pnpm`. Development is local-only for now (ADR-015).

```bash
cp .env.example .env.local   # public localhost URL only; production builds need NEXT_PUBLIC_APP_URL
pnpm install --frozen-lockfile
pnpm dev                     # http://localhost:3000
pnpm format:check            # pnpm format to fix
pnpm lint                    # ESLint, zero warnings allowed
pnpm typecheck               # next typegen && tsc --noEmit
pnpm test:unit               # Vitest, including token contrast checks
pnpm exec playwright install chromium   # once per machine (browser cache, not a global npm install)
pnpm test:e2e                # builds, serves on :3200, runs axe, responsive and keyboard tests
pnpm test:e2e:local          # same, for a busy dev machine: frees :3200 first, warns on high load, runs at low priority
pnpm build && pnpm start
pnpm intake:samples         # regenerates the synthetic intake samples in tests/fixtures/intake (commit the diff)
```

Local e2e performance: the webServer runs `scripts/e2e-serve.sh`, which rebuilds only when `src/`, config or the lockfile changed since the last e2e build (marker `.next/e2e-built`); CI always builds. Locally Playwright uses 3 workers (`E2E_WORKERS=n` overrides), a 60 s test timeout, and no traces (CI keeps 30 s and retain-on-failure traces). Real-time antivirus scanning of `.next`, `node_modules` and Playwright's browser cache was the main cause of hour-long runs; exclude them if policy allows, otherwise rely on CI for full runs and run only the touched specs locally.

`test:e2e` writes screenshots for manual review to `test-results/screenshots/<viewport>/` (gitignored). Database scripts (R0-03, verified): `pnpm db:start` (local Supabase without Studio/Realtime/etc.), `pnpm db:stop`, `pnpm db:reset` (local only, destructive), `pnpm db:types` (regenerates `src/server/db/database.types.ts`), `pnpm test:integration` (real local Auth, PostgREST, RLS and Storage; throws unless the API host is localhost). Docker is required. On this machine OrbStack provides it; if `docker` isn't on PATH use `export PATH=$PATH:/Applications/OrbStack.app/Contents/MacOS/xbin DOCKER_HOST=unix://$HOME/.orbstack/run/docker.sock`. Local keys come from `supabase status` and are never production values. For sign-in (R0-04) copy `API_URL` and `PUBLISHABLE_KEY` into `.env.local` as `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`; without them `/sign-in` shows an honest "not configured" notice and the build still succeeds. Seeding (R0-05): `pnpm db:seed` (`scripts/seed-local.ts`; loopback only, idempotent) creates two fictional demo users and one "Example" workspace via the Auth admin API and `create_wedding`; `pnpm db:fresh` = reset + seed (destructive, local only). `supabase/seed.sql` is intentionally empty. Demo password is a public local-only value in `src/lib/dev-accounts.ts`. The seed also adds real Hudson Valley venues and vendors (`scripts/seed-real-candidates.ts`) with public listing facts only (name, town, address, website, source page and check date), never invented prices, availability, reviews or personal contacts. Re-running the seed is safe: steps whose idempotency key an earlier run used are reported as "already seeded". Dev sign-in shortcut: under `pnpm dev` with a loopback `NEXT_PUBLIC_SUPABASE_URL`, `/sign-in` shows one-click "Sign in as Alex/Morgan" buttons (`isDevLoginEnabled`, re-checked in the `devSignIn` server action); a production build or remote Supabase never shows or accepts it, and `DEV_LOGIN=off` hides it locally. Env: `parsePublicEnv` (`src/lib/env.ts`) validates the Supabase pair (both or neither, https for remote hosts in production) so a half-configured build fails fast. Browsers: Chromium runs every spec; WebKit runs `tests/e2e/smoke.spec.ts`; Firefox runs the same smoke in CI and locally only with `E2E_FIREFOX=1` (its Playwright build didn't launch on the dev Mac). Install with `pnpm exec playwright install chromium webkit firefox`. CI `e2e` starts the local Supabase stack and fails (not skips) if it is missing. `tests/e2e/membership.spec.ts` needs the running local stack (Playwright reads it from `supabase status`, or `TEST_API_URL` and `TEST_PUBLISHABLE_KEY`) and is skipped otherwise.

## Reading vendor files (ADR-082)

Built and verified (INTAKE-2, INTAKE-5). Their use is described in `09-AI-AND-INTEGRATIONS.md` (Reading vendor files, Testing it).

```bash
pnpm intake:samples                 # regenerate tests/fixtures/intake: reader samples, then content samples, expected answers and fixture recordings (commit the diff)
pnpm ai:try <file>                  # read one local file, print values, sources, checks, tokens and estimated cost; saves nothing unless --out (options: --provider, --context ctx.json, --json, --yes)
pnpm ai:eval                        # score the content samples; writes test-results/ai-eval/report.md and report.json; exits 1 when a gate fails
pnpm ai:eval --provider anthropic   # the same with live requests: prints an estimate and asks first (--yes skips); --record writes the answers as new recordings
ant auth login                      # once per machine, for live reading on your own machine; or set ANTHROPIC_API_KEY
```

The scripts run under plain `node` with `--import ./scripts/lib/app-imports.ts`, a small resolve hook that maps `@/` to `src/`, finds extensionless `.ts` imports and stubs `server-only`; the package.json entries already pass it. Unit tests stub `server-only` the same way (`vitest.config.ts`). The generated fixtures are excluded from Prettier (`.prettierignore`); regenerate rather than reformat them. A paid run asks on the terminal; without a terminal and without `--yes` it sends nothing.

`node scripts/app-icons.ts` (INTAKE-9) draws the installed app's icons into `public/icons` from the palette; run it after changing the artwork and commit the PNGs. The share target needs the app served over HTTPS (or localhost) and installed from Chrome on Android; it can't be exercised in a desktop browser.

`pnpm mail:inbound <file.eml> --to <address>` (INTAKE-8) signs a saved email with `INBOUND_MAIL_WEBHOOK_SECRET` and posts it to the local app's `/api/inbound-mail` as the relay would; it refuses any host but this machine. `--auth "dmarc=fail"` shows a spoofed sender refused; `--url` picks the port (default 3000). To try it: set the three `INBOUND_MAIL_*` values in `.env.local`, create the address in Settings › Forwarding email, then `pnpm mail:inbound tests/fixtures/mail/forwarded-brochure.eml --to <address>` (the sample is from the demo login alex.example@example.test). The e2e server runs with `relay`, `in.wedding.test` and a test-only secret (`tests/e2e/inbound-mail.ts`).

## Expected workflow after bootstrap

```bash
pnpm install --frozen-lockfile
# Start local Supabase via documented CLI (Docker required) if configured
pnpm db:start
pnpm db:reset        # LOCAL only, destructive; never against production
pnpm dev
pnpm lint
pnpm typecheck
pnpm test:unit
pnpm test:integration
pnpm test:e2e
pnpm build
```
Scripts are contract names, not existing files. If no Docker, provide documented setup for isolated dev database or offline UI prototype explicitly labeled, never use fake auth for production. Set up migration generation/review and `db:types`. Add test setup for local auth users and two tenant fixtures. Local mail sink or copy link flow. Never reset or run destructive migrations remotely without explicit approval.

## Environment variables (proposed names)

| Variable | Scope | Required |
|---|---|---|
| NEXT_PUBLIC_APP_URL | public base URL | yes |
| NEXT_PUBLIC_SUPABASE_URL | public endpoint | yes |
| NEXT_PUBLIC_SUPABASE_ANON_KEY | public publishable/anon key as appropriate | yes |
| SUPABASE_SERVICE_ROLE_KEY | server only, narrow jobs | only if necessary |
| DATABASE_URL | server migration/worker only | if required by tooling |
| EMAIL_PROVIDER_API_KEY / EMAIL_FROM | server | optional delivery |
| AI_PROVIDER | server; `off`, `fixture` (test reader for the committed sample files) or `anthropic` (ADR-082, INTAKE-5) | no (default `off` in production, `fixture` elsewhere). The e2e server (`playwright.config.ts`) sets `fixture`, an empty `ANTHROPIC_API_KEY` and `AI_FILES_PER_WEDDING_DAY=3` so the paused state can be reached (INTAKE-6) |
| ANTHROPIC_API_KEY | server only; on a developer machine an `ant auth login` profile works instead | yes when `AI_PROVIDER=anthropic` in a deployment |
| AI_MODEL / AI_EFFORT | server; default `claude-opus-5-5` and `medium`, tuned with `pnpm ai:eval` | no |
| AI_DEBUG | server; `on` shows "How this was read" on the review screen, refused in production | no (default off) |
| AI_DAILY_LIMIT_USD / AI_FILES_PER_WEDDING_DAY | server; estimated-cost ceiling per day and files per wedding per day | no (defaults 5 and 30 outside production) |
| INBOUND_MAIL_PROVIDER / INBOUND_MAIL_DOMAIN / INBOUND_MAIL_WEBHOOK_SECRET | server; forwarding to a wedding address (INTAKE-8): `off` or `relay`, the addresses' domain, the relay's signing secret (32+ characters) | no (off unless all three are set; "isn't set up" shown) |
| MAPS_PROVIDER_KEY | server or restricted browser key | optional catalog/maps |
| CRON_SECRET / WEBHOOK_SECRET | server | if jobs/webhooks configured |
| FILE_SCAN_PROVIDER_KEY | server | if production uploads enabled |
| INTEGRATION_ENCRYPTION_KEY | server | R3 OAuth |
| STORAGE_MAX_BYTES / AI_BUDGET_LIMIT | validated config | relevant feature |
| CLIENT_IP_HEADER | server; name of the platform-set client-IP header (UX-15, ADR-031 addendum) | yes in production |
| RSVP_ADD_TO_CALENDAR | server; `off` hides the guest "Add to calendar" (UX-16) | no (default on) |
| GUEST_EMAIL | server; `on` enables the guest email outbox (UX-16) | no (default off) |
| MAIL_PROVIDER / MAIL_ALLOW_DEV_SINK | server; `dev-sink` = labelled local capture that reaches no one; production refuses it unless the allow is `true` (E2E only). No real provider exists yet (UX-16) | no |
| GUEST_SHUTTLES | server; `on` enables guest shuttles: event page card, `/plan/events/[eventId]/shuttles` and its CSV (UX-17) | no (default off) |
| GUEST_LODGING | server; `on` enables lodging: `/plan/lodging` and its CSV, the Budget page possible-costs card, the website hotels option, and (L2) the RSVP stay question (UX-17) | no (default off) |
| DAY_OF_CHECKIN | server; `on` enables day-of check-in: `/plan/day-of/[eventId]/check-in`, its attendance CSV and the agenda link (UX-17) | no (default off) |

Create `.env.example` with placeholders, no real credentials. Validate at startup per environment; optional adapters report unconfigured. Never expose service secrets through NEXT_PUBLIC. Production and staging separate projects/buckets/keys; use synthetic data in preview. Configure auth redirects/CORS, CSP, TLS, rate limiting, email domain and verified sender before enabling delivery.

## CI/CD

PR pipeline: install locked deps, typecheck, lint, unit, integration with isolated DB/migrations, build, E2E smoke and accessibility checks; secret/dependency scans; artifact screenshots/logs sanitized. Branch protection and human review for auth/RLS, migrations, money and guest data. Staging deploy after approved merge; smoke tests, migration dry run where possible, backup verification. Explicit owner approval before production release or external side effects. Use forward-compatible migrations (expand/backfill/contract), avoid destructive operations without rollback/restore plan. Pin provider configuration per environment.

## Monitoring and operations

Structured logs with request/correlation ID, actor pseudonymous ID, operation, status, latency; strip PII, tokens, contract content, raw query strings on capability routes. Error monitoring configured with scrubbing. Metrics: failed jobs, auth denials, conflict rates, export failures, email delivery, queue age, DB errors, slow pages, AI spend. Alerts for sustained failures, abuse and storage/cost limits. Set service quotas, timeout and file caps. Define recovery targets with owner before production (no unsupported SLA). Practice backup restore in isolated environment; audit and test erasure workflow. Incident steps: contain/revoke, preserve minimal evidence, assess scope, fix/verify, follow required notification procedures with legal guidance.

## Multi-agent workflow

One branch/worktree per ticket. Inspect `git status`, commits and ledger. No overwrite of uncommitted user work. Commit only if asked or repository convention permits; no push/deploy/install global software without approval. Merge serially and rerun tests after conflict resolution. Use handoff prompt to record files, migration ordering, test commands/results, open questions and next bounded ticket. No secrets or user data in logs/commits.

Private documents (R1-08): uploads need `SUPABASE_SECRET_KEY` (server only; local value is `SECRET_KEY` from `supabase status`; the e2e config injects it) or the Documents page shows "Not available yet". `DOCUMENTS_ALLOW_UNSCANNED_DOWNLOADS=true` enables downloads of validated but unscanned files and must stay unset in shared or production environments (no malware scanner exists; see ADR-020). Next.js `serverActions.bodySizeLimit` is 11 MB for the 10 MB cap.
