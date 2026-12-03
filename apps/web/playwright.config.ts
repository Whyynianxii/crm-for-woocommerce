import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './e2e',
  timeout: 60_000,
  use: {
    baseURL: 'http://localhost:3000',
    headless: true,
  },
  webServer: [
    {
      command: 'node ../api/dist/main.js',
      port: 4000,
      reuseExistingServer: true,
      env: {
        NODE_ENV: 'test',
        API_PORT: '4000',
        APP_BASE_URL: 'http://localhost:3000',
        STORAGE_DRIVER: 'memory',
        QUEUE_DRIVER: 'memory',
        WOO_PROVIDER: 'mock',
        EMAIL_PROVIDER: 'memory',
        LLM_PROVIDER: 'mock',
        JWT_SECRET: process.env.JWT_SECRET ?? 'e2e_jwt_secret_minimum_32_characters_long!',
        UNSUBSCRIBE_SECRET:
          process.env.UNSUBSCRIBE_SECRET ?? 'e2e_unsub_secret_minimum_32_characters_long',
        WOO_WEBHOOK_SECRET: process.env.WOO_WEBHOOK_SECRET ?? 'e2e_woo_webhook_secret',
        SEED_ADMIN_EMAIL: 'admin@crm-demo.local',
        SEED_ADMIN_PASSWORD: 'ChangeMeAdmin123!',
      },
    },
    {
      command: 'npm run start',
      port: 3000,
      reuseExistingServer: true,
      env: {
        API_INTERNAL_URL: 'http://localhost:4000',
      },
    },
  ],
});
