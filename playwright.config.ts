import { defineConfig, devices } from '@playwright/test';

const isCI = Boolean(process.env.CI);

const testDatabaseUrl = process.env.TEST_DATABASE_URL;
if (!testDatabaseUrl?.trim()) {
  throw new Error('TEST_DATABASE_URL is required to run Playwright tests.');
}

// Same defaults and environment variables as apps/api and apps/web/vite.config.ts.
const apiPort = Number(process.env.API_PORT) || 3001;
const webPort = Number(process.env.WEB_PORT) || 5173;

// https://playwright.dev/docs/test-configuration
export default defineConfig({
  testDir: './e2e',
  fullyParallel: true,
  forbidOnly: isCI,
  retries: isCI ? 2 : 0,
  reporter: [['list'], ['html', { open: 'never' }]],
  use: {
    baseURL: `http://localhost:${webPort}`,
    trace: 'retain-on-failure',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  // Playwright starts both apps before the tests and stops them afterwards.
  // Never reuse a dev server or touch the development database.
  webServer: [
    {
      command: 'npm run dev -w apps/api',
      url: `http://localhost:${apiPort}/api/version`,
      reuseExistingServer: false,
      env: { ...process.env, DATABASE_URL: testDatabaseUrl },
    },
    {
      command: 'npm run dev -w apps/web',
      url: `http://localhost:${webPort}`,
      reuseExistingServer: false,
    },
  ],
});
