---
name: bug-investigation
description: >-
  Reproduce and isolate user-reported UI, sync, or financial bugs in Expense Manager
  before editing code. Use whenever investigating a defect or production issue.
---

# Bug Investigation Workflow

1. **Check Issue Context**: Read `docs/PRODUCTION_BACKLOG.md` and `AGENTS.md` to verify module boundaries and invariants.
2. **Locate Exact Call Sites**: Search `js/*.js`, `index.html`, and `css/style.css` using `grep -n`. Inspect the exact lines before forming a hypothesis.
3. **Reproduce in Real Browser**:
   - Build the development `dist/` bundle (`CONTEXT=branch-deploy BRANCH=test npm run build`).
   - Write or run a Playwright test in `tests/e2e/` driving actual UI interactions (clicks, visible modals, keyboard input, viewport geometry).
   - Never rely on static source checks or programmatic method calls (e.g., `promptAddWallet(region, 'name')`) as proof of UI behavior.
4. **Root Cause Check**: Inspect computed styles, DOM state, `localStorage`, and network requests to isolate root cause before changing code.
5. **Narrow Fix**: Keep code edits minimal and strictly scoped to the verified root cause. Avoid unrelated refactoring.
