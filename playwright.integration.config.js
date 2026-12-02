import { defineConfig, devices } from '@playwright/test';

const port = Number(process.env.QA_PORT || 4174);
const baseURL = `http://127.0.0.1:${port}`;

export default defineConfig({
    testDir: './tests/integration',
    fullyParallel: false,
    forbidOnly: !!process.env.CI,
    retries: 0,
    workers: 1,
    timeout: 45_000,
    expect: {
        timeout: 12_000
    },
    reporter: [
        ['list']
    ],
    use: {
        ...devices['Desktop Chrome'],
        viewport: { width: 1280, height: 800 },
        baseURL,
        // Privacy & credential protection: never capture traces, screenshots, or videos on live auth runs
        trace: 'off',
        screenshot: 'off',
        video: 'off'
    },
    webServer: {
        command: `QA_PORT=${port} node scripts/serve-dist.mjs`,
        url: baseURL,
        reuseExistingServer: false,
        timeout: 30_000
    }
});
