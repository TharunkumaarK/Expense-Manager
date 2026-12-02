# Release Readiness Checklist

Do **not** merge `test` into `main` or deploy production until every gate below is satisfied.

## 1. Automated Deterministic Gates
- [ ] `npm run test:deployment` — All 16 build/CSP/SW/environment isolation checks pass.
- [ ] `npm run qa:financial` — All financial integrity, loan, budget, wallet, and sync concurrency suites pass cleanly.
- [ ] `npm run qa:release` — All Playwright E2E suites pass **without** `RELEASE_GATE` expected-failure exemptions (`0` unresolved P0/P1 blockers).
- [ ] Reproducible production build check passes: `CONTEXT=production BRANCH=main npm run build` (inspect only; do not leave prod `dist/` deployed or point tests at it).

## 2. Required Live Development Evidence
- [ ] Confirm both disposable accounts and all four protected credential variables in [Testing & QA](TESTING_AND_QA.md). Run `EM_DEV_ALLOW_MUTATIONS=1 REQUIRE_LIVE_INTEGRATION=1 npm run test:integration` from the exact clean release candidate. Retain the commit SHA, timestamp, and all six passing scenario results. Changes to the candidate invalidate the evidence.
- [ ] In development `nyetklojxqnawdtrrhma`, verify that `public.app_state.user_id` is a unique UUID and `state` is JSONB. Review the **development-only** [RPC SQL](../supabase/migrations/202612020001_discard_onboarding_draft.sql) and run it as the intended function owner only after review. If the earlier migration is already recorded, apply the reviewed replacement SQL explicitly in development.
- [ ] Inspect schema and privileges using `information_schema.columns`, `pg_constraint` or `pg_indexes`, `pg_policies`, and `pg_proc`/ `pg_get_functiondef`. Verify RLS is enabled, the function owner is trusted and can access the table, the function uses an empty search path, `anon` has no execute grant, `authenticated` can execute the RPC, and direct DELETE cannot bypass eligibility. Inspect table membership in `pg_publication_tables` for `supabase_realtime`. Keep production SQL and records separate.
- [ ] Resolve the **absent-row discard race**. On the current contract a device can prepare initialization, another device can receive `absent` from discard, and the first device can still insert its obsolete snapshot. A row lock protects existing rows only. Require a server-enforced discard/initialization fence and passing evidence from the named mandatory scenario before release. Existing owner UPDATE access also means RPC eligibility is a check of the current row, not immutable history.
- [ ] On the development preview, use disposable inboxes to verify real signup confirmation delivery, resend, confirmation-link navigation, and an expired link. Request a password reset, open the received link, set a replacement password, sign out, and sign in with it. Verify SMTP rate-limit messaging. Record only pass/fail and omit tokens, addresses, and screenshots containing account data.

## 3. Physical Device & Cross-Browser Spot Check
- [ ] Verify Safari on physical iOS hardware in browser and Home Screen PWA mode. Check sign-in and persisted logout, recovery links, Save & exit, discard availability, dialog focus, and background/foreground synchronization.
- [ ] Verify real desktop Chrome/Edge/Firefox on login, onboarding, transaction creation, and monthly closing/recovery.

## 4. Security & Git Hygiene Check
- [ ] Confirm `git diff main..test` contains no hardcoded passwords, personal financial exports, `.env` secrets, or `service_role` markers.
- [ ] Confirm `js/supabase-config.prod.js` and `js/supabase-config.dev.js` are unmodified and match their respective project refs.
- [ ] Explicit owner sign-off received before merging `test` → `main`.

## 5. Manual GitHub Branch Protection Setup
Because GitHub repository plan permissions vary (especially on private personal repos), configure branch rules manually in **GitHub Repository Settings → Branches / Rulesets**:
1. Protect `main` (and optionally `test`):
   - Require a pull request before merging to `main`.
   - Require status checks to pass before merging: select **`Production Release Gate`** from `.github/workflows/qa.yml` (which enforces `RELEASE_GATE=1`, forbids expected failures and skipped tests). Keep `Development QA` enabled for `test` branch pushes/PRs.
   - Do **not** auto-merge or auto-deploy `main` from CI.
2. Protect the `test` branch and configure the `dev-integration` environment to require owner review, restrict it to `test`, and hold all four integration secrets. Dispatch **Live Dev Supabase Release Evidence** manually from the reviewed candidate on `test`. Credentials never run in PR workflows.
3. The owner must compare the passing run’s commit to the intended candidate before approving merge. Where the GitHub plan or pull-request model cannot require the protected live job for the same commit, enforce this comparison manually. A green deterministic gate or older live job does not satisfy this prerequisite.
