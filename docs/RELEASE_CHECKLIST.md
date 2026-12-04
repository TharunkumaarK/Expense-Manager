# Release Readiness Checklist

Do **not** merge `test` into `main` or deploy production until every gate below is satisfied.

## 1. Automated Deterministic Gates
- [ ] `npm run test:deployment` — All 16 build/CSP/SW/environment isolation checks pass.
- [ ] `npm run qa:financial` — All financial integrity, loan, budget, wallet, and sync concurrency suites pass cleanly.
- [ ] `npm run qa:release` — All Playwright E2E suites pass **without** `RELEASE_GATE` expected-failure exemptions (`0` unresolved P0/P1 blockers).
- [ ] Reproducible production build check passes: `CONTEXT=production BRANCH=main npm run build` (inspect only; do not leave prod `dist/` deployed or point tests at it).

## 2. Required Live Development Evidence
Use the following order for the development project `nyetklojxqnawdtrrhma`.

1. Confirm the connected project and inspect the migration history. Verify `public.app_state` has a unique UUID `user_id`, JSONB `state`, and `timestamptz updated_at`. Check that `auth.users.id` is a UUID primary key, that RLS is enabled on `app_state`, and that existing owner SELECT and UPDATE policies isolate accounts. Confirm the migration role is the trusted table/function owner or has the required privileges, including the ability to bypass table RLS inside the narrow definer functions. Inspect Realtime publication membership separately.
2. Apply [202612020001](../supabase/migrations/202612020001_discard_onboarding_draft.sql), then [202612020002](../supabase/migrations/202612020002_fence_app_state_initialization.sql) through the development migration workflow before serving the updated client. Pause onboarding writes during the migration and client rollout. If the reviewed 001 is already recorded, apply only 002. If an older definition of 001 is installed, bring its discard eligibility definition up to the reviewed 001 before applying 002. The repo has no live evidence that either migration has been applied.
3. Verify authenticated execution of the three public RPCs and denial for anonymous callers, direct INSERT/DELETE/TRUNCATE access, direct access to the fence table, and execution of the internal helpers. Verify the empty search paths, owner checks, restrictive INSERT/DELETE policies, and the history protection trigger. Keep the existing owner SELECT and conditional UPDATE paths. Check that no additional client-callable definer RPC can insert or delete `app_state`; 002 revokes the obsolete experimental CAS RPC if installed. A pre-fence client update remains compatible for established accounts, but initial setup needs the updated client.
4. Provision two confirmed, empty, disposable development Auth accounts with no other active devices. Set the four protected variables in [Testing & QA](TESTING_AND_QA.md). Run `EM_DEV_ALLOW_MUTATIONS=1 REQUIRE_LIVE_INTEGRATION=1 npm run test:integration` from the exact clean candidate. Retain the SHA, timestamp, and all six passing scenarios, including stale initialization rejection and fresh initialization after discard. A different candidate requires new evidence.
5. The suite removes eligible synthetic drafts through the RPC and retains immutable established fixtures. For another run, use two fresh disposable accounts, or have the trusted development owner reset only the two verified `em-live-` fixture rows after stopping their sessions. For an owner reset, take the account fence lock with `_lock_app_state_initialization(user_id)`, delete the verified synthetic row, and increment that account's generation in the same transaction. Preserve Auth accounts and all unrecognized data. Never run this cleanup on production.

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
2. Protect the `test` branch and keep the four integration secrets in the `dev-integration` environment restricted to `test`. Require owner review where available. From the reviewed `test` candidate, the owner can dispatch **Automated QA & Release Gate** and select the mutation authorization checkbox. The live job runs only after the strict deterministic gate passes for that commit. Credentials are scoped to the live job.
3. **Enabling Manual `workflow_dispatch` When `main` Is the Default Branch**:
   Add only a dispatch stub at `.github/workflows/qa.yml` on `main` through an explicitly owner-approved infrastructure change. Give the stub the same workflow name and `run_live_integration` boolean input as `test`, with the default set to `false`, and a single job that prints the branch-selection instructions. Include `[skip netlify]` in the PR title and the final commit on `main` to suppress Netlify builds for this change. **Run workflow → Branch: `test`** uses the full workflow on `test`. Leave the checkbox clear for deterministic verification alone.
4. The owner must compare the passing run’s commit to the intended candidate before approving merge. Where the GitHub plan or pull-request model cannot require the protected live job for the same commit, enforce this comparison manually. A green deterministic gate or older live job does not satisfy this prerequisite.
