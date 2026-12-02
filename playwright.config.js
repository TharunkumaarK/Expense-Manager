import { defineConfig, devices } from '@playwright/test';

const port = Number(process.env.QA_PORT || 4173);
const baseURL = `http://127.0.0.1:${port}`;

const projects = [
    {
        name: 'chromium-desktop',
        use: {
            ...devices['Desktop Chrome'],
            viewport: { width: 1280, height: 800 }
        }
    },
    {
        name: 'chromium-mobile',
        grep: /@mobile|@smoke/,
        use: {
            ...devices['Pixel 7'],
            viewport: { width: 390, height: 844 }
        }
    }
];

if (process.env.CI || process.env.ENABLE_FIREFOX === '1') {
    projects.push({
        name: 'firefox-desktop',
        grep: /@cross-browser|@smoke/,
        use: {
            ...devices['Desktop Firefox'],
            viewport: { width: 1280, height: 800 }
        }
    });
}

if (process.env.ENABLE_WEBKIT === '1') {
    projects.push({
        name: 'webkit-mobile-emulation',
        grep: /@mobile|@smoke/,
        use: {
            ...devices['iPhone 14'],
            viewport: { width: 390, height: 844 }
        }
    });
}

export default defineConfig({
    testDir: './tests/e2e',
    fullyParallel: true,
    forbidOnly: !!process.env.CI,
    retries: process.env.CI ? 1 : 0,
    workers: process.env.CI ? 2 : undefined,
    timeout: 30_000,
    expect: {
        timeout: 7_000
    },
    reporter: [
        ['list'],
        ['html', { outputFolder: 'playwright-report', open: 'never' }],
        ['json', { outputFile: 'test-results/results.json' }]
    ],
    use: {
        baseURL,
        serviceWorkers: 'block',
        trace: 'retain-on-failure',
        screenshot: 'only-on-failure',
        video: 'off',
        actionTimeout: 10_000,
        navigationTimeout: 15_000
    },
    projects,
    webServer: {
        command: 'node scripts/serve-dist.mjs',
        url: baseURL,
        reuseExistingServer: !process.env.CI,
        timeout: 30_000,
        stdout: 'pipe',
        stderr: 'pipe'
    }
});
