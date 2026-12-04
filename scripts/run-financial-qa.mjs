import { spawnSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');

const suites = [
    { name: 'Deployment & Build Security Gate', cmd: ['node', ['--test', 'scripts/test-deployment.mjs']] },
    { name: 'Supabase Mock Fidelity Contract', cmd: ['node', ['--test', 'tests/unit/supabase-mock-contract.test.mjs', 'tests/unit/live-integration-gate.test.mjs']] },
    { name: 'Targeted Financial Integrity (F01-F06 + 11-step)', cmd: ['node', ['scratch/test_final_release_targeted_integrity.js']] },
    { name: 'Sync Concurrency & Note Fingerprinting', cmd: ['node', ['scratch/test_phase5_final_hotfix.js']] },
    { name: 'Wallet Balances & Operations', cmd: ['node', ['scratch/test_wallets_pass5.js']] },
    { name: 'Wallet Rename Cascading', cmd: ['node', ['scratch/test_wallet_rename_cascading.js']] },
    { name: 'Budgets & Categories Invariants', cmd: ['node', ['scratch/test_budgets_pass4.js']] },
    { name: 'Loan Tracker EMI Logging', cmd: ['node', ['scratch/test_loan_tracker_logging.js']] },
    { name: 'Loan Configurable Percentage', cmd: ['node', ['scratch/test_loan_configurable_percentage.js']] },
    { name: 'Loan Deletion & Tenure', cmd: ['node', ['scratch/test_loan_deletion_and_tenure.js']] },
    { name: 'Loan Region Settings', cmd: ['node', ['scratch/test_loan_region_settings.js']] },
    { name: 'Phase 1 Corrections & Remittance Format', cmd: ['node', ['scratch/test_phase1_final_corrections.js']] },
    { name: 'Phase 1 UX Simplification Checks', cmd: ['node', ['scratch/test_ux_simplification_phase1.js']] },
    { name: 'Financial Engine Static Architecture', cmd: ['python3', ['scratch/test_phase5_financial_engine.py', '--static-only']] }
];

let passed = 0;
const failures = [];

for (const suite of suites) {
    process.stdout.write(`\n==> Running: ${suite.name} ...\n`);
    const [bin, args] = suite.cmd;
    const res = spawnSync(bin, args, { cwd: root, encoding: 'utf8' });
    if (res.status === 0) {
        passed++;
        console.log(`[PASS] ${suite.name}`);
    } else {
        failures.push({ name: suite.name, status: res.status, stderr: res.stderr, stdout: res.stdout });
        console.error(`[FAIL] ${suite.name} (exit ${res.status})`);
        if (res.stdout) console.error(res.stdout.slice(-1000));
        if (res.stderr) console.error(res.stderr.slice(-1000));
    }
}

console.log(`\n============================================================`);
console.log(`Financial & Deployment QA Summary: ${passed}/${suites.length} suites passed.`);
if (failures.length > 0) {
    console.error(`Failed suites: ${failures.map(f => f.name).join(', ')}`);
    process.exit(1);
}
console.log(`============================================================`);
