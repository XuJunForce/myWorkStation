import { defineConfig } from '@playwright/test'

const port = process.env.MWS_TEST_PORT || '47822'
const executablePath = process.env.MWS_BROWSER_PATH

export default defineConfig({
  testDir: './tests',
  workers: 1,
  forbidOnly: Boolean(process.env.CI),
  use: {
    baseURL: `http://127.0.0.1:${port}`,
    headless: true,
    launchOptions: executablePath ? { executablePath } : undefined,
    viewport: { width: 1440, height: 1000 }
  },
  webServer: {
    command: 'bash scripts/test-server.sh',
    url: `http://127.0.0.1:${port}/api/health`,
    reuseExistingServer: false,
    gracefulShutdown: { signal: 'SIGTERM', timeout: 5000 },
    timeout: 120000
  }
})
