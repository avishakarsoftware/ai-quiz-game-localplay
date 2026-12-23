import { defineConfig } from '@playwright/test';
import recoveryConfig from './playwright.managed-player-recovery.config';

// Same loopback-only/network-isolated runner; the existing eight-case matrix
// remains selected by its own config and is never imported as test code here.
export default defineConfig({
    ...recoveryConfig,
    testMatch: 'managed-player-persistence.mock.spec.ts',
    outputDir: process.env.MANAGED_RECOVERY_RESULTS_DIR ? process.env.MANAGED_RECOVERY_RESULTS_DIR + '/persistence' : 'test-results/managed-persistence',
});
