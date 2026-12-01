import { defineConfig, devices } from '@playwright/test';

const port = Number(process.env.QA_PORT || 4174);
const baseURL = `http://127.0.0.1:${port}`;

export default defineConfig({
    testDir: './tests/integration',
    fullyParallel: false,
    retries: 0,
    workers: 1,
    timeout: 45_000,
    expect: {
        timeout: 12_000
    },
    reporter: [
        ['list'],
        ['html', { outputFolder: 'playwright-report-integration', open: 'never' }]
    ],
    use: {
        ...devices['Desktop Chrome'],
        viewport: { width: 1280, height: 800 },
        baseURL,
        trace: 'retain-on-failure',
        screenshot: 'only-on-failure'
    },
    webServer: {
        command: `QA_PORT=${port} node scripts/serve-dist.mjs`,
        url: baseURL,
        reuseExistingServer: false,
        timeout: 30_000
    }
});
