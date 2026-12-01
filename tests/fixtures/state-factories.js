export function todayIsoDate() {
    const d = new Date();
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
}

export function currentMonthKey() {
    return todayIsoDate().slice(0, 7);
}

export function defaultCategories() {
    return {
        JP: [
            { id: 'jp-food', name: 'Food & Groceries', icon: 'shopping-basket', budget: 30000, isActive: true, contributesToTotalBudget: true },
            { id: 'jp-dining', name: 'Dining Out', icon: 'utensils', budget: 15000, isActive: true, contributesToTotalBudget: true },
            { id: 'jp-transport', name: 'Transport', icon: 'train-front', budget: 10000, isActive: true, contributesToTotalBudget: true },
            { id: 'jp-misc', name: 'Miscellaneous', icon: 'wrench', budget: 5000, isActive: true, contributesToTotalBudget: true }
        ],
        IN: [
            { id: 'in-petrol', name: 'Petrol & Fuel', icon: 'fuel', budget: 3000, isActive: true, contributesToTotalBudget: true },
            { id: 'in-home', name: 'Home Needs', icon: 'home', budget: 5000, isActive: true, contributesToTotalBudget: true },
            { id: 'in-ration', name: 'Ration & Groceries', icon: 'shopping-basket', budget: 6000, isActive: true, contributesToTotalBudget: true },
            { id: 'in-misc', name: 'Miscellaneous', icon: 'wrench', budget: 2000, isActive: true, contributesToTotalBudget: true }
        ],
        DE: [
            { id: 'de-groceries', name: 'Groceries & Supermarket', icon: 'shopping-basket', budget: 300, isActive: true, contributesToTotalBudget: true },
            { id: 'de-misc', name: 'Miscellaneous', icon: 'wrench', budget: 100, isActive: true, contributesToTotalBudget: true }
        ]
    };
}

export function createStandardState(overrides = {}) {
    const monthKey = overrides.currentMonthKey || currentMonthKey();
    const base = {
        schemaVersion: 3,
        revision: 1,
        currentMonthKey: monthKey,
        closedMonths: {},
        wallets: {
            'Salary Account': { id: 'Salary Account', name: 'Salary Account', type: 'bank', region: 'JP', currency: '¥', color: '#047857', theme: 'emerald-salary', balance: 200000 },
            'Cash': { id: 'Cash', name: 'Cash', type: 'cash', region: 'JP', currency: '¥', color: '#d97706', theme: 'amber-gold', balance: 25000 },
            'Bank Account': { id: 'Bank Account', name: 'Bank Account', type: 'bank', region: 'IN', currency: '₹', color: '#800020', theme: 'burgundy-axis', balance: 50000 }
        },
        categories: defaultCategories(),
        budgets: {
            JP: { enabled: true, monthlyTotal: 100000, rolloverEnabled: true },
            IN: { enabled: false, monthlyTotal: 0, rolloverEnabled: false },
            DE: { enabled: false, monthlyTotal: 0, rolloverEnabled: false }
        },
        rolloverCarryover: { JP: 0, IN: 0, DE: 0 },
        transactions: [],
        history: [],
        preferences: {
            activeCountries: ['JP', 'IN'],
            defaultCountry: 'JP',
            onboardingCompleted: true,
            onboardingStep: 4,
            draftSaved: false
        },
        analyticsExclusions: ['jp-misc'],
        loanConfig: { enabled: false, country: 'IN', currency: '₹', totalPrincipal: 0, principalLeft: 0, emi: 0, duesPaid: 0, totalDues: 0 }
    };

    return {
        ...base,
        ...overrides,
        preferences: { ...base.preferences, ...(overrides.preferences || {}) },
        budgets: { ...base.budgets, ...(overrides.budgets || {}) },
        wallets: overrides.wallets || base.wallets,
        categories: overrides.categories || base.categories,
        rolloverCarryover: { ...base.rolloverCarryover, ...(overrides.rolloverCarryover || {}) }
    };
}
