const { defineConfig } = require('@playwright/test');

const TEST_PORT = 3099;

module.exports = defineConfig({
  testDir: './tests',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [['list'], ['html', { open: 'never' }]],
  use: {
    baseURL: `http://127.0.0.1:${TEST_PORT}`
  },
  webServer: {
    command: 'node src/server.js',
    url: `http://127.0.0.1:${TEST_PORT}/api/health`,
    reuseExistingServer: false,
    timeout: 15000,
    env: {
      PORT: String(TEST_PORT),
      DB_PATH: ':memory:'
    }
  }
});
