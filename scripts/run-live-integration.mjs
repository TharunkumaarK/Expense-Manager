import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const hasPrimaryCreds = Boolean(process.env.EM_DEV_TEST_EMAIL && process.env.EM_DEV_TEST_PASSWORD);
const isMandatory = process.env.REQUIRE_LIVE_INTEGRATION === '1';

if (!hasPrimaryCreds) {
    console.log('============================================================');
    console.log('LIVE DEV SUPABASE INTEGRATION: BLOCKED / NOT EXECUTED');
    console.log('Reason: EM_DEV_TEST_EMAIL and EM_DEV_TEST_PASSWORD are not set.');
    console.log('Target environment: Development Supabase ONLY (nyetklojxqnawdtrrhma).');
    console.log('Optional secondary isolation vars: EM_DEV_TEST_EMAIL_SECONDARY, EM_DEV_TEST_PASSWORD_SECONDARY.');
    console.log('Configure dedicated non-owner dev credentials to run live auth & sync tests.');
    console.log('============================================================');
    process.exit(isMandatory ? 1 : 0);
}

const res = spawnSync('npx', ['playwright', 'test', '--config=playwright.integration.config.js'], {
    cwd: root,
    stdio: 'inherit'
});
process.exit(res.status ?? 1);
