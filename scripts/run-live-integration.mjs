import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { LIVE_PROJECT_REF, livePrerequisite } from './live-integration-env.mjs';

const root = resolve(import.meta.dirname, '..');
const mandatory = process.env.REQUIRE_LIVE_INTEGRATION === '1';
const prerequisite = livePrerequisite();

if (prerequisite) {
    console.log(`LIVE DEV SUPABASE INTEGRATION BLOCKED (${LIVE_PROJECT_REF}). ${prerequisite}`);
    process.exit(mandatory ? 1 : 0);
}

function git(...args) {
    const result = spawnSync('git', args, { cwd: root, encoding: 'utf8' });
    return result.status === 0 ? result.stdout.trim() : null;
}

const commit = git('rev-parse', 'HEAD');
const status = git('status', '--porcelain');
if (!commit || status === null || (mandatory && status !== '')) {
    console.error('LIVE DEV SUPABASE INTEGRATION BLOCKED. Mandatory evidence requires a clean, identifiable commit.');
    process.exit(1);
}

console.log(`Live development target ${LIVE_PROJECT_REF}. Candidate ${commit}${status ? ' (working tree changes; not release evidence)' : ''}.`);
const result = spawnSync(process.execPath, ['node_modules/@playwright/test/cli.js', 'test', '--config=playwright.integration.config.js'], {
    cwd: root,
    stdio: 'inherit',
    env: { ...process.env, DEBUG: '', PWDEBUG: '0' }
});
if (result.status === 0 && git('rev-parse', 'HEAD') === commit && (!mandatory || git('status', '--porcelain') === '')) {
    if (mandatory) console.log(`LIVE DEV SUPABASE INTEGRATION PASS for ${commit} at ${new Date().toISOString()}.`);
    else console.log('LIVE DEV SUPABASE INTEGRATION PASS. Run in mandatory mode to obtain commit-bound release evidence.');
    process.exit(0);
}
console.error('LIVE DEV SUPABASE INTEGRATION FAILED. No release evidence was issued.');
process.exit(1);
