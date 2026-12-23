import { defineConfig, devices } from '@playwright/test';

// Root owns the loopback Vite process. This config never starts a backend or
// server, and refuses a remote base even if the caller has live-test env set.
const baseURL = process.env.PLAYWRIGHT_BASE_URL || 'http://127.0.0.1:5173';
const base = new URL(baseURL);
if (base.protocol !== 'http:' || !['127.0.0.1', 'localhost', '[::1]'].includes(base.hostname)) {
    throw new Error('Managed recovery mock tests require an HTTP loopback Vite base URL.');
}

export default defineConfig({
    testDir: './e2e',
    testMatch: 'managed-player-recovery.mock.spec.ts',
    fullyParallel: false,
    workers: 1,
    retries: 0,
    timeout: 180_000,
    expect: { timeout: 10_000 },
    reporter: 'list',
    outputDir: process.env.MANAGED_RECOVERY_RESULTS_DIR ? process.env.MANAGED_RECOVERY_RESULTS_DIR + '/recovery' : 'test-results/managed-recovery',
    use: {
        baseURL,
        ...devices['Desktop Chrome'],
        viewport: { width: 1280, height: 900 },
        serviceWorkers: 'block',
        trace: 'retain-on-failure',
        screenshot: 'only-on-failure',
        video: 'off',
    },
});
