/**
 * Comprehensive Final Release Gate Targeted Financial Integrity Verification Suite
 * 
 * Verifies Findings F01 - F06 and Section 11 End-to-End Sequence:
 * - F01: Dashboard Recent Activity visibility across calendar boundaries
 * - F02: EMI payment creation, input validation & double submission prevention
 * - F03: Loan payment editing, non-tracked isolation & overpayment reversibility
 * - F04: Historical balance reconstruction during delayed monthly closing
 * - F05: Authoritative calendar date validation across all mutation paths
 * - F06: Fail-closed atomic state replacement on persistence failure
 * - E2E: 11-step complete financial lifecycle sequence
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

function createHarness() {
    const elements = {};
    const alerts = [];

    const getOrCreateElement = (id) => {
        if (!elements[id]) {
            elements[id] = {
                id,
                value: '',
                textContent: '',
                innerText: '',
                innerHTML: '',
                dataset: {},
                classList: {
                    _classes: new Set(),
                    add(c) { this._classes.add(c); },
                    remove(c) { this._classes.delete(c); },
                    contains(c) { return this._classes.has(c); },
                    toggle(c, force) {
                        if (force === undefined) {
                            if (this.contains(c)) this.remove(c); else this.add(c);
                        } else if (force) this.add(c); else this.remove(c);
                    }
                },
                style: {},
                options: [],
                children: [],
                setAttribute(k, v) { this[k] = v; },
                getAttribute(k) { return this[k] || null; },
                removeAttribute(k) { delete this[k]; },
                addEventListener() {},
                removeEventListener() {},
                focus() {},
                blur() {},
                click() {},
                firstElementChild: null,
                appendChild(c) { this.children.push(c); return c; },
                removeChild(c) {
                    const idx = this.children.indexOf(c);
                    if (idx !== -1) this.children.splice(idx, 1);
                    return c;
                },
                querySelectorAll: () => [],
                querySelector: () => null,
                getClientRects: () => []
            };
        }
        return elements[id];
    };

    const domStore = new Proxy(elements, {
        get(target, prop) {
            if (typeof prop === 'symbol') return target[prop];
            return getOrCreateElement(prop);
        }
    });

    const documentMock = {
        getElementById: getOrCreateElement,
        querySelector: (sel) => {
            if (sel.startsWith('#')) return getOrCreateElement(sel.slice(1));
            return getOrCreateElement('mock-' + sel.replace(/[^a-zA-Z0-9]/g, ''));
        },
        querySelectorAll: () => [],
        createElement: (tag) => {
            const el = getOrCreateElement('dyn-' + Math.random().toString(36).slice(2, 7));
            el.tagName = tag.toUpperCase();
            return el;
        },
        activeElement: null,
        body: getOrCreateElement('body'),
        addEventListener() {},
        removeEventListener() {}
    };

    const storageMock = {
        _store: {},
        getItem(k) { return this._store[k] !== undefined ? this._store[k] : null; },
        setItem(k, v) { this._store[k] = String(v); },
        removeItem(k) { delete this._store[k]; },
        clear() { this._store = {}; }
    };

    const sandbox = {
        console,
        setTimeout,
        clearTimeout,
        setInterval,
        clearInterval,
        Date,
        Math,
        Number,
        String,
        Boolean,
        Array,
        Object,
        JSON,
        RegExp,
        Set,
        Map,
        Intl,
        confirm: () => true,
        alert: (msg) => { alerts.push(String(msg)); },
        SUPABASE_CONFIG: { storageKey: 'em_release_gate_test' },
        CountryConfig: require('../js/country-config.js').CountryConfig,
        localStorage: storageMock,
        document: documentMock,
        window: null,
        lucide: { createIcons: () => {} },
        requestAnimationFrame: (cb) => { cb(); return 1; },
        cancelAnimationFrame: () => {}
    };
    sandbox.window = sandbox;
    sandbox.global = sandbox;

    const ctx = vm.createContext(sandbox);

    const storageCode = fs.readFileSync(path.join(__dirname, '../js/storage.js'), 'utf8');
    const walletCode = fs.readFileSync(path.join(__dirname, '../js/wallet.js'), 'utf8');
    const appCode = fs.readFileSync(path.join(__dirname, '../js/app.js'), 'utf8');

    vm.runInContext(storageCode, ctx);
    vm.runInContext(walletCode, ctx);
    vm.runInContext(appCode, ctx);

    return {
        storage: ctx.storage,
        walletManager: ctx.walletManager,
        app: ctx.app,
        domStore,
        alerts,
        getOrCreateElement,
        localStorage: storageMock,
        ctx
    };
}

async function runReleaseGateTests() {
    console.log('================================================================================');
    console.log('EXPENSE MANAGER — FINAL RELEASE GATE TARGETED INTEGRITY SUITE');
    console.log('================================================================================\n');

    let totalAssertions = 0;
    const check = (desc, cond) => {
        totalAssertions++;
        assert(cond, desc);
        console.log(`  [PASS] ${desc}`);
    };

    // -------------------------------------------------------------------------
    // FINDING F01: Dashboard Recent Activity Across Calendar Boundary
    // -------------------------------------------------------------------------
    console.log('--- FINDING F01: Dashboard Visibility Across Calendar Boundary ---');
    {
        const h = createHarness();
        // 1. November financial month, unfinalized
        h.storage.state.currentMonthKey = '2026-11';
        h.storage.state.preferences.onboardingCompleted = true;
        h.storage.state.preferences.activeCountries = ['JP'];
        h.storage.state.wallets = {
            'Cash': { id: 'Cash', type: 'cash', region: 'JP', balance: 50000, currency: '¥' }
        };
        h.storage.state.categories = {
            JP: [{ id: 'jp-food', name: 'Food', budget: 30000, isActive: true }]
        };
        h.storage.state.transactions = [];
        h.storage.saveData();

        // 1b. Record November transaction
        h.walletManager.addExpense('Cash', 'jp-food', 2000, 'Nov Expense', '2026-11-15');

        // 2. Advance calendar to December and record December expense & income
        const decExpenseDate = '2026-12-01';
        const decIncomeDate = '2026-12-02';
        h.walletManager.addExpense('Cash', 'jp-food', 5000, 'Dec Groceries', decExpenseDate);
        h.walletManager.addIncome('Cash', 10000, 'Dec Bonus', decIncomeDate);

        // 3. Verify wallet balance
        check('F01.1: Wallet balance reflects Dec transactions (50000 - 2000 - 5000 + 10000 = 53000)',
            h.storage.state.wallets['Cash'].balance === 53000);

        // 4. Inspect Dashboard Recent Activity (current view = home-view)
        h.app.currentView = 'home-view';
        h.app.viewingMonthKey = null; // viewing current finances
        h.app.renderTransactions();

        const badge = h.domStore['dash-recent-count-badge'];
        const list = h.domStore['recent-transactions-list'];

        check('F01.2: Dashboard count badge reflects 3 continuous ledger transactions',
            badge.innerText.includes('3 Recorded'));
        check('F01.3: Dashboard recent list HTML includes December Groceries',
            list.innerHTML.includes('Dec Groceries'));
        check('F01.4: Dashboard recent list HTML includes December Bonus',
            list.innerHTML.includes('Dec Bonus'));

        // 5. Inspect dedicated Transactions page
        h.app.renderTransactionsPage();
        const ledgerTimeline = h.domStore['ledger-timeline-container'];
        check('F01.5: Dedicated Transactions page displays Dec transactions',
            ledgerTimeline.innerHTML.includes('Dec Groceries') && ledgerTimeline.innerHTML.includes('Dec Bonus'));

        // 6. Monthly budget for November must remain strictly November scope (only Nov 2000 spent, not 7000)
        const novSpent = h.walletManager.getTotalSpent('JP', h.app.getActiveTransactions());
        check('F01.6: November monthly budget calculation strictly excludes Dec expense',
            novSpent === 2000);
    }

    // -------------------------------------------------------------------------
    // FINDING F02: EMI Payment Creation & Validation
    // -------------------------------------------------------------------------
    console.log('\n--- FINDING F02: EMI Payment Creation and Validation ---');
    {
        const h = createHarness();
        h.storage.state.preferences.onboardingCompleted = true;
        h.storage.state.preferences.activeCountries = ['IN', 'JP'];
        h.storage.state.wallets = {
            'HDFC': { id: 'HDFC', type: 'bank', region: 'IN', currency: '₹', balance: 50000 },
            'CashJP': { id: 'CashJP', type: 'cash', region: 'JP', currency: '¥', balance: 100000 }
        };
        h.storage.state.loanConfig = {
            enabled: true,
            country: 'IN',
            currency: '₹',
            repaymentWallet: 'HDFC',
            totalPrincipal: 200000,
            principalLeft: 150000,
            totalDues: 12,
            duesPaid: 3,
            emi: 15000
        };
        h.storage.state.closedMonths = {
            '2026-10': { status: 'closed' }
        };
        h.storage.saveData();

        // 1. Rejection: Zero or negative amount
        h.domStore['log-emi-date'].value = '2026-11-20';
        h.domStore['log-emi-wallet'].value = 'HDFC';
        h.domStore['log-emi-amount'].value = '0';
        const resZero = await h.app.saveLogEmiPayment();
        check('F02.1: Zero payment rejected', resZero === false && h.storage.state.wallets['HDFC'].balance === 50000);

        h.domStore['log-emi-amount'].value = '-500';
        const resNeg = await h.app.saveLogEmiPayment();
        check('F02.2: Negative payment rejected', resNeg === false && h.storage.state.loanConfig.principalLeft === 150000);

        // 2. Rejection: Nonfinite and extreme values
        h.domStore['log-emi-amount'].value = 'NaN';
        const resNaN = await h.app.saveLogEmiPayment();
        check('F02.3: Nonfinite NaN rejected', resNaN === false);

        h.domStore['log-emi-amount'].value = '1e15';
        const resOverflow = await h.app.saveLogEmiPayment();
        check('F02.4: Payment exceeding 1e12 numerical limit rejected', resOverflow === false);

        // 3. Rejection: Precision bound violations
        h.domStore['log-emi-amount'].value = '1500.12345'; // > 2 decimal places in INR
        const resPrecision = await h.app.saveLogEmiPayment();
        check('F02.5: INR payment exceeding 2 decimal places rejected', resPrecision === false);

        // 4. Rejection: Closed month date
        h.domStore['log-emi-amount'].value = '15000';
        h.domStore['log-emi-date'].value = '2026-10-15'; // 2026-10 is closed
        const resClosed = await h.app.saveLogEmiPayment();
        check('F02.6: Payment in closed month rejected', resClosed === false && h.storage.state.loanConfig.duesPaid === 3);

        // 5. Rejection: Incompatible currency/region wallet
        h.domStore['log-emi-date'].value = '2026-11-20';
        h.domStore['log-emi-wallet'].value = 'CashJP'; // JPY wallet for INR loan
        const resIncompat = await h.app.saveLogEmiPayment();
        check('F02.7: Incompatible currency wallet rejected', resIncompat === false && h.storage.state.wallets['CashJP'].balance === 100000);

        // 6. Rapid double submission prevention
        h.domStore['log-emi-wallet'].value = 'HDFC';
        h.domStore['log-emi-amount'].value = '15000';
        h.domStore['log-emi-date'].value = '2026-11-20';
        h.domStore['log-emi-note'].value = 'EMI #4';

        // Simulate rapid double click
        h.app._isSubmitting = true;
        const resBlocked = await h.app.saveLogEmiPayment();
        h.app._isSubmitting = false;
        check('F02.8: Rapid second submission blocked by submission coordinator', resBlocked === false);

        // 7. Valid EMI payment execution
        const resValid = await h.app.saveLogEmiPayment();
        check('F02.9: Valid EMI payment accepted', resValid === true);
        check('F02.10: Wallet debited by exact amount (50000 - 15000 = 35000)',
            h.storage.state.wallets['HDFC'].balance === 35000);
        check('F02.11: Loan dues count advanced (3 -> 4)',
            h.storage.state.loanConfig.duesPaid === 4);
        check('F02.12: Principal reduced (150000 - 15000 = 135000)',
            h.storage.state.loanConfig.principalLeft === 135000);

        const tx = h.storage.state.transactions[0];
        check('F02.13: Transaction flagged with isLoanPayment: true and subType: loan_emi',
            tx.isLoanPayment === true && tx.subType === 'loan_emi');
        check('F02.14: Transaction records exact principalReduction metadata',
            tx.principalReduction === 15000);
    }

    // -------------------------------------------------------------------------
    // FINDING F03: Loan Payment Editing, Reversal & Non-Tracked Isolation
    // -------------------------------------------------------------------------
    console.log('\n--- FINDING F03: Loan Payment Editing, Non-Tracked Isolation & Reversals ---');
    {
        const h = createHarness();
        h.storage.state.preferences.onboardingCompleted = true;
        h.storage.state.preferences.activeCountries = ['IN'];
        h.storage.state.wallets = {
            'HDFC': { id: 'HDFC', type: 'bank', region: 'IN', currency: '₹', balance: 100000 }
        };
        h.storage.state.loanConfig = {
            enabled: true,
            country: 'IN',
            currency: '₹',
            repaymentWallet: 'HDFC',
            totalPrincipal: 50000,
            principalLeft: 5000, // only 5000 remaining
            totalDues: 12,
            duesPaid: 11,
            emi: 5000
        };
        h.storage.state.categories = {
            IN: [{ id: 'in-loan', name: 'Loan EMI' }]
        };
        h.storage.saveData();

        // 1. Unrelated ordinary expense with category 'in-loan'
        h.walletManager.addExpense('HDFC', 'in-loan', 1200, 'Unrelated Bank Fee', '2026-11-20');
        const unrelatedTx = h.storage.state.transactions[0];

        // Edit ordinary expense amount
        h.walletManager.updateTransaction(unrelatedTx.id, { amount: 1500 });
        check('F03.1: Editing unrelated expense does NOT modify Loan Tracker principalLeft',
            h.storage.state.loanConfig.principalLeft === 5000);
        check('F03.2: Editing unrelated expense does NOT modify duesPaid',
            h.storage.state.loanConfig.duesPaid === 11);

        // Delete ordinary expense
        h.walletManager.deleteTransaction(unrelatedTx.id);
        check('F03.3: Deleting unrelated expense does NOT modify Loan Tracker principalLeft',
            h.storage.state.loanConfig.principalLeft === 5000);
        check('F03.4: Deleting unrelated expense does NOT modify duesPaid',
            h.storage.state.loanConfig.duesPaid === 11);
        check('F03.5: Wallet balance cleanly restored (100000)',
            h.storage.state.wallets['HDFC'].balance === 100000);

        // 2. Unrelated expense with 'Loan EMI' in note text
        h.walletManager.addExpense('HDFC', 'in-misc', 800, 'Discussed Loan EMI with branch manager', '2026-11-20');
        const noteTx = h.storage.state.transactions[0];
        h.walletManager.updateTransaction(noteTx.id, { amount: 900 });
        h.walletManager.deleteTransaction(noteTx.id);
        check('F03.6: Note containing "Loan EMI" does NOT mutate Loan Tracker on edit or deletion',
            h.storage.state.loanConfig.principalLeft === 5000 && h.storage.state.loanConfig.duesPaid === 11);

        // 3. Tracked EMI Payment Overpayment Clamping & Mathematical Reversibility
        h.domStore['log-emi-wallet'].value = 'HDFC';
        h.domStore['log-emi-amount'].value = '6000'; // 6000 paid against 5000 principal
        h.domStore['log-emi-date'].value = '2026-11-21';
        h.domStore['log-emi-note'].value = 'Final Payment with Overpayment';

        await h.app.saveLogEmiPayment();
        const emiTx = h.storage.state.transactions[0];
        check('F03.7: Principal clamped at zero upon overpayment',
            h.storage.state.loanConfig.principalLeft === 0);
        check('F03.8: Transaction recorded exact actual reduction of 5000',
            emiTx.principalReduction === 5000);

        // Edit amount from 6000 down to 4000 (now 1000 should remain)
        h.walletManager.updateTransaction(emiTx.id, { amount: 4000 });
        check('F03.9: Editing overpayment down to 4000 restores exactly 1000 principalLeft (5000 - 4000 = 1000)',
            h.storage.state.loanConfig.principalLeft === 1000);

        // Delete the tracked payment completely
        await h.app.deleteTx(emiTx.id);
        check('F03.10: Deleting tracked payment restores exact initial principal (5000)',
            h.storage.state.loanConfig.principalLeft === 5000);
        check('F03.11: Deleting tracked payment restores initial duesPaid (11)',
            h.storage.state.loanConfig.duesPaid === 11);
        check('F03.12: Wallet balance restored to 100000',
            h.storage.state.wallets['HDFC'].balance === 100000);
    }

    // -------------------------------------------------------------------------
    // FINDING F04: Historical Balance Accuracy During Delayed Closing
    // -------------------------------------------------------------------------
    console.log('\n--- FINDING F04: Historical Balance Accuracy During Delayed Closing ---');
    {
        const h = createHarness();
        h.storage.state.preferences.onboardingCompleted = true;
        h.storage.state.preferences.activeCountries = ['JP'];
        h.storage.state.currentMonthKey = '2026-11';
        h.storage.state.wallets = {
            'Salary': { id: 'Salary', type: 'bank', region: 'JP', currency: '¥', balance: 150000 },
            'Savings': { id: 'Savings', type: 'bank', region: 'JP', currency: '¥', balance: 50000 }
        };
        h.storage.state.categories = {
            JP: [{ id: 'jp-food', name: 'Food', budget: 40000, isActive: true }]
        };
        h.storage.state.budgets = {
            JP: { enabled: true, monthlyTotal: 40000, rolloverEnabled: true, carryover: 0 }
        };

        // November expense
        h.walletManager.addExpense('Salary', 'jp-food', 10000, 'Nov groceries', '2026-11-25');
        // Nov 30 wallet balance is 140000

        // In December (before Nov closing): December 1 expense & domestic transfer
        h.walletManager.addExpense('Salary', 'jp-food', 5000, 'Dec coffee', '2026-12-01');
        h.walletManager.transfer('Salary', 'Savings', 15000, 'Dec savings transfer', '2026-12-02');

        // Current wallet state after December activity:
        // Salary: 140000 - 5000 - 15000 = 120000
        // Savings: 50000 + 15000 = 65000
        check('F04.1: Live wallet balances reflect December transactions (Salary 120k, Savings 65k)',
            h.storage.state.wallets['Salary'].balance === 120000 && h.storage.state.wallets['Savings'].balance === 65000);

        // Finalize November on December 5
        const snapshot = await h.storage.closeCurrentMonth('Monthly Closing', '2026-11');

        // Verify reconstructed period-end balance in November snapshot:
        // Salary should rewind December transactions (+5000 expense, +15000 transfer) = 140000
        // Savings should rewind December transfer (-15000 transfer) = 50000
        const snapSalary = snapshot.walletsSnapshot['Salary'].balance;
        const snapSavings = snapshot.walletsSnapshot['Savings'].balance;

        check('F04.2: November historical snapshot reconstructs true period-end Salary balance (140,000, not 120,000)',
            snapSalary === 140000);
        check('F04.3: November historical snapshot reconstructs true period-end Savings balance (50,000, not 65,000)',
            snapSavings === 50000);
        check('F04.4: Live wallet balance remains untouched by month closing (Salary 120,000)',
            h.storage.state.wallets['Salary'].balance === 120000);
        check('F04.5: November budget spent calculation strictly accounts only for Nov 10,000',
            snapshot.JPSpent === 10000);
        check('F04.6: Rollover carryover added is exact (40,000 budget - 10,000 spent = 30,000)',
            snapshot.JPRolloverAdded === 30000);

        // Duplicate closure idempotency
        const dupSnapshot = await h.storage.closeCurrentMonth('Duplicate Close', '2026-11');
        check('F04.7: Duplicate closure is idempotent and returns identical sealed snapshot',
            dupSnapshot.walletsSnapshot['Salary'].balance === 140000);

        // Multiple unfinalized months historical balance reconstruction
        // Oct 2026 wallet balance before Nov & Dec transactions:
        // Adding Nov txs (10000 Nov expense) + Dec txs (5000 Dec expense, 15000 Dec transfer) = 150,000
        const octWallets = h.storage.reconstructPeriodEndWallets('2026-10');
        check('F04.8: Multi-month delayed closing reconstructs Oct period-end Salary balance (150,000)',
            octWallets['Salary'].balance === 150000);
        check('F04.9: Multi-month delayed closing reconstructs Oct period-end Savings balance (50,000)',
            octWallets['Savings'].balance === 50000);
    }

    // Recovery calculations must preserve known budgets even when the next month starts fresh.
    {
        const { storage, localStorage } = createHarness();
        storage.getCurrentMonthKey = () => '2026-11';
        storage.state.currentMonthKey = '2026-10';
        storage.state.preferences.onboardingCompleted = true;
        storage.state.preferences.activeCountries = ['JP', 'IN', 'DE'];
        storage.state.budgets = {
            JP: { enabled: true, monthlyTotal: 10000, carryover: 2500, rolloverEnabled: true },
            IN: { enabled: true, monthlyTotal: 100.10, carryover: 0.20, rolloverEnabled: false },
            DE: { enabled: false, monthlyTotal: 300, carryover: 50, rolloverEnabled: true }
        };
        storage.state.transactions = [
            { id: 'oct-jp', type: 'expense', amount: 4000, region: 'JP', date: '2026-10-15' },
            { id: 'oct-in', type: 'expense', amount: 100.30, region: 'IN', date: '2026-10-31' },
            { id: 'oct-de', type: 'expense', amount: 20, region: 'DE', date: '2026-10-31' },
            { id: 'nov-jp', type: 'expense', amount: 21000, region: 'JP', date: '2026-11-01' },
            { id: 'invalid', type: 'expense', amount: 9000, region: 'JP', date: '2026-10-32' }
        ];
        const before = JSON.stringify(storage.state);
        const carry = storage.getBudgetRecoveryPreview('continue');
        const fresh = storage.getBudgetRecoveryPreview('fresh');
        const october = fresh.monthsPreview[0].countries;
        check('F04.10: Fresh preview preserves regular budget, incoming rollover and actual spending',
            october.JP.baseBudget === 10000 && october.JP.carryoverPrior === 2500 && october.JP.spent === 4000);
        check('F04.11: Fresh preview keeps the unused amount and resets only the next allowance',
            october.JP.unused === 8500 && october.JP.rolloverAdded === 0 && fresh.activeMonthSummary.countries.JP.totalAvailable === 10000);
        check('F04.12: Carry option adds unused allowance separately to the next regular budget',
            carry.activeMonthSummary.countries.JP.totalAvailable === 18500);
        check('F04.13: Exact consumption and disabled budgeting produce no outgoing rollover',
            carry.monthsPreview[0].countries.IN.unused === 0 && carry.monthsPreview[0].countries.IN.rolloverAdded === 0 &&
            carry.monthsPreview[0].countries.DE.rolloverAdded === 0 && carry.monthsPreview[0].countries.DE.spent === 20);
        check('F04.14: Preview leaves accounting state untouched', JSON.stringify(storage.state) === before);
        storage.getCurrentMonthKey = () => '2026-12';
        const review = storage.getBudgetRecoveryPreview('review');
        check('F04.15: Missing historical settings require a decision rather than inventing values',
            review.canCommit === false && review.monthsPreview[1].countries.JP.baseBudget === null);
        const resolved = storage.getBudgetRecoveryPreview('continue');
        check('F04.16: Explicit continuation passes the October allowance to November and bounds overspend at zero',
            resolved.monthsPreview[1].countries.JP.carryoverPrior === 8500 &&
            resolved.monthsPreview[1].countries.JP.unused === 0 && resolved.activeMonthSummary.countries.JP.carryover === 0);
        storage.state.transactions = storage.state.transactions.filter(tx => tx.id !== 'invalid');
        storage.state.transactions.find(tx => tx.id === 'oct-in').amount = 80.10;
        storage.saveData();
        const ready = storage.getBudgetRecoveryPreview('continue');
        check('F04.17: Disabling outgoing rollover leaves the verified incoming allowance available',
            ready.monthsPreview[0].countries.IN.totalAvailable === 100.30 &&
            ready.monthsPreview[0].countries.IN.unused === 20.20 && ready.monthsPreview[0].countries.IN.rolloverAdded === 0);
        const savedBefore = JSON.stringify(storage.state);
        const key = storage.getActiveStorageKey();
        const write = localStorage.setItem;
        localStorage.setItem = function (name, value) {
            if (name === key) throw new Error('Injected recovery write failure');
            return write.call(this, name, value);
        };
        await assert.rejects(storage.commitBudgetRecovery('continue', {}, ready.stateToken), /Local persistence failed/);
        localStorage.setItem = write;
        check('F04.18: Recovery persistence failure restores the complete pre-commit state',
            JSON.stringify(storage.state) === savedBefore && localStorage.getItem(key) === savedBefore);
        const invalid = await storage.commitBudgetRecovery('review', { '2026-11': { JP: { baseBudget: -1 } } }, ready.stateToken);
        check('F04.19: Invalid recovery inputs cannot finalize any month',
            invalid.success === false && JSON.stringify(storage.state) === savedBefore);
        const done = await storage.commitBudgetRecovery('continue', {}, ready.stateToken);
        check('F04.20: Recovery seals all periods once and keeps wallets and ledger intact',
            done.success && storage.state.closedMonths['2026-10'].JPRolloverAdded === 8500 &&
            storage.state.closedMonths['2026-11'].JPRolloverAdded === 0 &&
            JSON.stringify(storage.state.wallets) === JSON.stringify(JSON.parse(savedBefore).wallets) &&
            JSON.stringify(storage.state.transactions) === JSON.stringify(JSON.parse(savedBefore).transactions));
        const finalized = localStorage.getItem(key);
        const duplicate = await storage.commitBudgetRecovery('continue', {}, ready.stateToken);
        check('F04.21: Repeated recovery leaves the finalized revision and allowance untouched',
            duplicate.code === 'ALREADY_FINALIZED' && localStorage.getItem(key) === finalized);
    }

    {
        const { storage, localStorage } = createHarness();
        storage.getCurrentMonthKey = () => '2026-10';
        storage.state.currentMonthKey = '2026-10';
        storage.state.preferences.onboardingCompleted = true;
        storage.state.preferences.activeCountries = ['JP', 'IN', 'DE'];
        storage.state.budgets = {
            JP: { enabled: true, monthlyTotal: 10000, carryover: 500, rolloverEnabled: true },
            IN: { enabled: true, monthlyTotal: 100.20, carryover: 0, rolloverEnabled: true },
            DE: { enabled: false, monthlyTotal: 200, carryover: 0, rolloverEnabled: false }
        };
        storage.state.transactions = [
            { id: 'oct-jp', type: 'expense', amount: 3000, region: 'JP', date: '2026-10-15' },
            { id: 'oct-in', type: 'expense', amount: 70.10, region: 'IN', date: '2026-10-15' }
        ];
        storage.saveData();
        const nextBudgets = { JP: { baseBudget: 12000 }, IN: { baseBudget: 105.15, carryForward: false } };
        const manual = storage.getMonthlyClosingPreview('2026-10', nextBudgets);
        check('F04.22: Manual preview applies independent rollover choices and next regular budgets',
            manual.success && manual.countries.JP.nextTotalAvailable === 19500 &&
            manual.countries.IN.nextTotalAvailable === 105.15 &&
            manual.countries.IN.unused === 30.10 && manual.countries.IN.rolloverAdded === 0 &&
            manual.countries.DE.canChooseRollover === false);

        storage.state.transactions[0].amount = 3500;
        storage.saveData();
        const key = storage.getActiveStorageKey();
        const afterEdit = localStorage.getItem(key);
        const staleManual = await storage.closeCurrentMonth('Stale manual preview', '2026-10', nextBudgets, manual.stateToken);
        check('F04.23: Manual closing rejects a stale preview without writing',
            staleManual.conflict === true && localStorage.getItem(key) === afterEdit);

        storage.getCurrentMonthKey = () => '2026-11';
        const choices = { JP: true, IN: false };
        const recovery = storage.getBudgetRecoveryPreview('review', {}, choices);
        check('F04.24: Recovery permits a separate decision for each country',
            recovery.canCommit && recovery.activeMonthSummary.countries.JP.totalAvailable === 17000 &&
            recovery.activeMonthSummary.countries.IN.totalAvailable === 100.20);
        const invalid = await storage.commitBudgetRecovery('review', {}, recovery.stateToken, { JP: 'true' });
        check('F04.25: Recovery rejects a non-boolean rollover decision without writing',
            invalid.success === false && localStorage.getItem(key) === afterEdit);

        storage.state.transactions[1].amount = 72.10;
        storage.saveData();
        const revised = localStorage.getItem(key);
        const stale = await storage.commitBudgetRecovery('review', {}, recovery.stateToken, choices);
        check('F04.26: Recovery rejects a stale preview without finalizing the month',
            stale.conflict === true && localStorage.getItem(key) === revised && !storage.state.closedMonths['2026-10']);

        for (const budget of Object.values(storage.state.budgets)) budget.enabled = false;
        storage.getCurrentMonthKey = () => '2026-12';
        const disabled = storage.getBudgetRecoveryPreview();
        check('F04.27: Disabled budgets need no choice and missing history remains unknown',
            disabled.canCommit && !disabled.requiresBudgetDecision &&
            disabled.monthsPreview[1].countries.JP.baseBudget === null &&
            disabled.activeMonthSummary.countries.JP.carryover === 0);
    }

    // -------------------------------------------------------------------------
    // FINDING F05: Consistent Transaction Calendar Date Validation
    // -------------------------------------------------------------------------
    console.log('\n--- FINDING F05: Consistent Calendar Date Validation Across Mutation Boundary ---');
    {
        const h = createHarness();
        h.storage.state.preferences.onboardingCompleted = true;
        h.storage.state.preferences.activeCountries = ['JP', 'IN'];
        h.storage.state.wallets = {
            'Cash': { id: 'Cash', type: 'cash', region: 'JP', currency: '¥', balance: 50000 },
            'Bank': { id: 'Bank', type: 'bank', region: 'JP', currency: '¥', balance: 50000 },
            'India': { id: 'India', type: 'bank', region: 'IN', currency: '₹', balance: 50000 }
        };
        h.storage.state.categories = {
            JP: [{ id: 'jp-food', name: 'Food', budget: 10000, isActive: true }]
        };
        h.storage.saveData();

        const invalidDates = [
            '2026-02-29', // 2026 is non-leap year
            '2026-02-30', // February 30 does not exist
            '2026-04-31', // April has only 30 days
            '2026-13-01', // Month 13
            '2026-00-15', // Month 0
            '2026-11-00', // Day 0
            '2026-11-32', // Day 32
            'not-a-date',
            ''
        ];

        for (const badDate of invalidDates) {
            const expRes = h.walletManager.addExpense('Cash', 'jp-food', 100, 'Test Bad Date', badDate);
            check(`F05.1: addExpense rejects invalid date '${badDate}'`, expRes === false);

            const incRes = h.walletManager.addIncome('Cash', 100, 'Test Bad Date', badDate);
            check(`F05.2: addIncome rejects invalid date '${badDate}'`, incRes === false);

            const xferRes = h.walletManager.transfer('Cash', 'Bank', 100, 'Test Bad Date', badDate);
            check(`F05.3: transfer rejects invalid date '${badDate}'`, xferRes === false);

            const remRes = h.walletManager.remittance('Cash', 'India', 1000, 550, 'Test Bad Date', badDate);
            check(`F05.4: remittance rejects invalid date '${badDate}'`, remRes === false);
        }

        // Valid leap-year date accepted
        const validLeap = h.walletManager.addExpense('Cash', 'jp-food', 500, 'Leap Day', '2028-02-29');
        check('F05.5: addExpense accepts valid leap year date 2028-02-29', validLeap === true);

        // Update transaction rejects invalid date
        const tx = h.storage.state.transactions[0];
        const updateBadDate = h.walletManager.updateTransaction(tx.id, { date: '2026-02-30' });
        check('F05.6: updateTransaction rejects invalid calendar date', updateBadDate === false);
        check('F05.7: Transaction date remained untouched', tx.date === '2028-02-29');

        // Authoritative getTransactionUtcDay exposed and accurate
        check('F05.8: getTransactionUtcDay validates Gregorian calendar accurately',
            typeof h.ctx.getTransactionUtcDay === 'function' &&
            Number.isFinite(h.ctx.getTransactionUtcDay('2028-02-29')) &&
            isNaN(h.ctx.getTransactionUtcDay('2027-02-29')));
    }

    // -------------------------------------------------------------------------
    // FINDING F06: Fail-Closed Atomic State Replacement on Persistence Failure
    // -------------------------------------------------------------------------
    console.log('\n--- FINDING F06: Atomic State Replacement & Persistence Failure ---');
    {
        const h = createHarness();
        h.storage.state.preferences.onboardingCompleted = true;
        h.storage.state.wallets = {
            'Cash': { id: 'Cash', type: 'cash', region: 'JP', currency: '¥', balance: 50000 }
        };
        h.storage.state.transactions = [{ id: 'tx-1', type: 'expense', walletId: 'Cash', amount: 1000, date: '2026-11-20' }];
        h.storage.state.revision = 5;
        h.storage.saveData();

        const preStateString = JSON.stringify(h.storage.state);

        // Simulate localStorage failure during continuous ledger migration
        const origSetItem = h.localStorage.setItem;
        h.localStorage.setItem = () => {
            throw new Error('QuotaExceededError: storage is full');
        };

        const incomingRawState = {
            currentMonthKey: '2026-11',
            wallets: {
                'Cash': { id: 'Cash', type: 'cash', region: 'JP', currency: '¥', balance: 999999 } // corrupted/tampered
            },
            transactions: [{ id: 'tx-2', type: 'income', walletId: 'Cash', amount: 999999, date: '2026-11-21' }]
        };

        const preview = h.storage.previewContinuousLedgerMigration(incomingRawState);
        check('F06.1: Migration preview parses incoming document', preview.success === true);

        const applied = h.storage.applyContinuousLedgerMigration(preview);
        check('F06.2: applyContinuousLedgerMigration returns false when localStorage fails', applied === false);

        // In-memory state must NOT retain the incoming corrupted balance
        check('F06.3: In-memory state preserved prior valid wallet balance (50,000, not 999,999)',
            h.storage.state.wallets['Cash'].balance === 50000);
        check('F06.4: In-memory state preserved prior transaction list',
            h.storage.state.transactions.length === 1 && h.storage.state.transactions[0].id === 'tx-1');

        // Restore setItem
        h.localStorage.setItem = origSetItem;

        // Mutation failure inside runExclusive rolls back cleanly
        const preRev = h.storage.state.revision;
        let mutationThrew = false;
        try {
            await h.storage.runExclusive(async (state) => {
                state.wallets['Cash'].balance = 123456;
                throw new Error('Simulated failure during mutation');
            });
        } catch (e) {
            mutationThrew = true;
        }

        check('F06.5: runExclusive re-throws mutation failure', mutationThrew === true);
        check('F06.6: In-memory balance rolled back to 50,000 after mutation failure',
            h.storage.state.wallets['Cash'].balance === 50000);
        check('F06.7: Revision not advanced after mutation failure',
            h.storage.state.revision === preRev);

        // Required state accessors and history getters remain usable after rollback
        h.storage.state.history = [{ monthKey: '2026-10', closedAt: '2026-10-31T23:59:59.000Z', status: 'closed' }];
        h.storage._attachHistoryGetters(h.storage.state);
        h.storage._attachBudgetAccessors(h.storage.state);
        h.storage.saveData();

        try {
            await h.storage.runExclusive(async (state) => {
                state.wallets['Cash'].balance = 999999;
                throw new Error('Failure testing getter preservation');
            });
        } catch (e) { }

        check('F06.8: History getters remain attached and functional after runExclusive rollback',
            Array.isArray(h.storage.state.history) && Array.isArray(h.storage.state.history[0].transactions));
        check('F06.9: Budget accessors remain attached and functional after runExclusive rollback',
            typeof h.storage.state.jpTotalBudget !== 'undefined');
    }

    // -------------------------------------------------------------------------
    // SECTION 11: Focused End-to-End Financial Lifecycle Sequence
    // -------------------------------------------------------------------------
    console.log('\n--- SECTION 11: 11-Step Financial Lifecycle Sequence ---');
    {
        const h = createHarness();
        // 1. Initialize wallet with ¥100,000 (and destination wallet with ¥0)
        h.storage.state.preferences.onboardingCompleted = true;
        h.storage.state.preferences.activeCountries = ['JP'];
        h.storage.state.wallets = {
            'WalletA': { id: 'WalletA', type: 'bank', region: 'JP', currency: '¥', balance: 100000 },
            'WalletB': { id: 'WalletB', type: 'cash', region: 'JP', currency: '¥', balance: 0 }
        };
        h.storage.state.categories = {
            JP: [{ id: 'jp-food', name: 'Food', budget: 50000, isActive: true }]
        };
        h.storage.state.transactions = [];
        h.storage.saveData();

        check('Step 1: WalletA initialized with ¥100,000', h.storage.state.wallets['WalletA'].balance === 100000);

        // 2. Record income of ¥50,000
        await h.storage.runExclusive(async () => {
            return h.walletManager.addIncome('WalletA', 50000, 'Salary', '2026-11-01');
        });
        check('Step 2: Balance after ¥50k income = ¥150,000', h.storage.state.wallets['WalletA'].balance === 150000);

        // 3. Record expense of ¥5,000
        await h.storage.runExclusive(async () => {
            return h.walletManager.addExpense('WalletA', 'jp-food', 5000, 'Dinner', '2026-11-02');
        });
        check('Step 3: Balance after ¥5k expense = ¥145,000', h.storage.state.wallets['WalletA'].balance === 145000);

        // 4. Edit expense to ¥8,000
        const expTx = h.storage.state.transactions.find(t => t.note === 'Dinner');
        await h.storage.runExclusive(async () => {
            return h.walletManager.updateTransaction(expTx.id, { amount: 8000, note: 'Special Dinner' });
        });
        check('Step 4: Balance after editing expense to ¥8k = ¥142,000', h.storage.state.wallets['WalletA'].balance === 142000);

        // 5. Transfer ¥20,000 to WalletB
        await h.storage.runExclusive(async () => {
            return h.walletManager.transfer('WalletA', 'WalletB', 20000, 'Transfer to cash', '2026-11-03');
        });
        check('Step 5a: Balance after transfer = ¥122,000', h.storage.state.wallets['WalletA'].balance === 122000);
        check('Step 5b: WalletB balance after transfer = ¥20,000', h.storage.state.wallets['WalletB'].balance === 20000);

        // 6. Reload application state
        const savedJson = h.localStorage.getItem(h.storage.getActiveStorageKey());
        h.storage.state = JSON.parse(savedJson);
        h.storage._attachHistoryGetters(h.storage.state);
        h.storage._attachBudgetAccessors(h.storage.state);

        // 7. Verify reloaded state
        check('Step 6-7: Reloaded state preserves WalletA balance of ¥122,000', h.storage.state.wallets['WalletA'].balance === 122000);
        check('Step 6-7: Reloaded state preserves WalletB balance of ¥20,000', h.storage.state.wallets['WalletB'].balance === 20000);

        // 8. Delete the expense
        await h.storage.runExclusive(async () => {
            return h.walletManager.deleteTransaction(expTx.id);
        });
        check('Step 8: Balance after deleting expense = ¥130,000', h.storage.state.wallets['WalletA'].balance === 130000);

        // 9. Reverse the transfer by deleting it
        const xferTx = h.storage.state.transactions.find(t => t.type === 'transfer');
        await h.storage.runExclusive(async () => {
            return h.walletManager.deleteTransaction(xferTx.id);
        });

        // 10. Verify final source-wallet balance is ¥150,000
        check('Step 10: Final WalletA balance restored to ¥150,000', h.storage.state.wallets['WalletA'].balance === 150000);

        // 11. Verify destination wallet is restored to original balance (¥0)
        check('Step 11: Destination WalletB balance restored to ¥0', h.storage.state.wallets['WalletB'].balance === 0);
    }

    console.log(`\n================================================================================`);
    console.log(`ALL RELEASE GATE TARGETED CHECKS PASSED: ${totalAssertions}/${totalAssertions} assertions (0 failures)!`);
    console.log(`================================================================================`);
}

runReleaseGateTests().catch(err => {
    console.error('Test Suite Failed:', err);
    process.exit(1);
});
