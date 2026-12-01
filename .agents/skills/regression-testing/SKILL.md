---
name: regression-testing
description: >-
  Write and run Playwright E2E regression tests against the compiled development build.
  Use when adding coverage, fixing UI defects, or verifying responsive layouts.
---

# Regression Testing Workflow

1. **Target Compiled Build**: Ensure Playwright serves the development `dist/` output (`nyetklojxqnawdtrrhma`), never raw uncompiled files or production config.
2. **Real User Interactions**: Use role-based or visible text/id selectors. Trigger flows via real clicks, typing, form submits, reloads, and keyboard navigation (`Escape`).
3. **Deterministic Simulation**:
   - Mock Supabase HTTP/auth routes in `tests/e2e/` using `tests/fixtures/` helpers rather than calling live endpoints.
   - Use `page.clock` for month transitions and closing/recovery flows.
   - Use separate Playwright browser contexts for multi-device sync tests.
4. **Honest Known-Issue Tracking**:
   - If reproducing a confirmed unresolved issue, mark it via `markKnownBug(testInfo, 'PROD-XXX', ...)` rather than weakening assertions.
   - Verify expected failures still execute and fail cleanly for the documented reason.
5. **Run Commands**:
   - Browser E2E: `npm run test:e2e`
   - Combined local QA: `npm run qa`
   - Failure inspection: `npm run test:e2e:report`
