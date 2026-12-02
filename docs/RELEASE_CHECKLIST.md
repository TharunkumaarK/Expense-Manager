# Release Readiness Checklist

Do **not** merge `test` into `main` or deploy production until every gate below is satisfied.

## 1. Automated Deterministic Gates
- [ ] `npm run test:deployment` — All 16 build/CSP/SW/environment isolation checks pass.
- [ ] `npm run qa:financial` — All financial integrity, loan, budget, wallet, and sync concurrency suites pass cleanly.
- [ ] `npm run qa:release` — All Playwright E2E suites pass **without** `RELEASE_GATE` expected-failure exemptions (`0` unresolved P0/P1 blockers).
- [ ] Reproducible production build check passes: `CONTEXT=production BRANCH=main npm run build` (inspect only; do not leave prod `dist/` deployed or point tests at it).

## 2. Live Development Verification (Manual / Opt-in Integration)
- [ ] Configure `EM_DEV_TEST_EMAIL` and `EM_DEV_TEST_PASSWORD` (dedicated dev test user, never owner personal account) and run `npm run test:integration`.
- [ ] Manually test real email signup, confirmation link click, resend confirmation, expired link handling, and password reset on the Netlify **test/preview** deployment against dev Supabase (`nyetklojxqnawdtrrhma`).

## 3. Physical Device & Cross-Browser Spot Check
- [ ] Verify real Safari on iOS (Playwright mobile/WebKit emulation is useful for geometry checks but is **not** a substitute for real Safari/iOS verification).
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
2. Create an optional GitHub Environment `dev-integration` (protected/manual trigger or `workflow_dispatch`) holding secrets `EM_DEV_TEST_EMAIL` and `EM_DEV_TEST_PASSWORD` (`REQUIRE_LIVE_INTEGRATION=1` fails closed if secrets are empty). Never expose those secrets to `pull_request` workflows from forks.
