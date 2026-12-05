import { defineConfig, devices } from '@playwright/test';

// Launch QA checks (tests/qa). Serves site/ the way the host does: no dev scripts, byte ranges, gzip.
export default defineConfig({
  testDir: '../tests/qa',
  fullyParallel: true,
  reporter: [['list'], ['json', { outputFile: 'out/qa-results.json' }]],
  use: {
    baseURL: 'http://localhost:5174',
    trace: 'off',
    launchOptions: process.env.PW_CHROMIUM ? { executablePath: process.env.PW_CHROMIUM } : {},
  },
  projects: [
    { name: 'phone', use: { ...devices['Desktop Chrome'], viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } },
    { name: 'laptop', use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } } },
  ],
  webServer: { command: 'node serve.mjs 5174', cwd: '.', url: 'http://localhost:5174', reuseExistingServer: true },
});
