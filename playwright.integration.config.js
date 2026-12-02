import { defineConfig, devices } from '@playwright/test';
import { livePrerequisite } from './scripts/live-integration-env.mjs';

const prerequisite = livePrerequisite();
if (prerequisite) throw new Error(`Live development integration blocked. ${prerequisite}`);

const port = 4174;
const baseURL = `http://127.0.0.1:${port}`;

export default defineConfig({
    testDir: './tests/integration',
    fullyParallel: false,
    forbidOnly: true,
    retries: 0,
    workers: 1,
    timeout: 90_000,
    expect: { timeout: 15_000 },
    reporter: [['./tests/integration/private-reporter.mjs']],
    outputDir: 'live-test-results',
    use: {
        ...devices['Desktop Chrome'],
        viewport: { width: 1280, height: 800 },
        baseURL,
        serviceWorkers: 'block',
        trace: 'off',
        screenshot: 'off',
        video: 'off'
    },
    webServer: {
        command: 'node scripts/serve-dist.mjs',
        env: { QA_PORT: String(port), QA_SKIP_BUILD: '0', QA_BUILD_BRANCH: 'test' },
        url: baseURL,
        reuseExistingServer: false,
        timeout: 30_000
    }
});
