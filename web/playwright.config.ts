import { defineConfig } from '@playwright/test'
const port = 8741
export default defineConfig({
  testDir: './e2e',
  timeout: 45000,
  workers: 1,
  retries: 0,
  reporter: 'list',
  use: {
    baseURL: 'http://127.0.0.1:' + port,
    viewport: { width: 1440, height: 970 },
    trace: 'retain-on-failure',
    ...(process.env.PW_CHROME ? { channel: 'chrome' } : {}),
  },
  webServer: {
    command: 'go run .',
    cwd: '..',
    url: 'http://127.0.0.1:' + port + '/health',
    timeout: 160000,
    reuseExistingServer: false,
    env: {
      SF_LISTEN: '127.0.0.1:' + port,
      SF_DB: ':memory:',
      SF_SEED: '1',
      SF_MYSQL_DSN: '',
      SF_AMQP_URL: '',
      SF_REDIS_ADDR: '',
      SF_PASSWORD_ADMIN: '',
      SF_PASSWORD_SELLER: '',
      SF_PASSWORD_COURIER: '',
      SF_PASSWORD_WAREHOUSE: '',
    },
  },
})
