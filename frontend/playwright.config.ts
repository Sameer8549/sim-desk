import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  timeout: 60_000,
  expect: {
    timeout: 15_000,
  },
  use: {
    baseURL: process.env.E2E_BASE_URL || "http://127.0.0.1:8443",
    trace: "on-first-retry",
  },
  ...(process.env.E2E_SKIP_WEBSERVER === "true"
    ? {}
    : {
        webServer: [
          {
            command: "node ../backend/dist/server.js",
            url: "http://127.0.0.1:3001/health",
            reuseExistingServer: !process.env.CI,
            timeout: 60_000,
            env: {
              NODE_ENV: "development",
              HOST: "127.0.0.1",
              PORT: "3001",
              DATABASE_URL:
                process.env.DATABASE_URL || "postgresql://simdesk@localhost:5432/simdesk",
              CORS_ORIGIN: "http://127.0.0.1:8443,http://localhost:8443",
              APP_URL: "http://127.0.0.1:8443",
              PUBLIC_APP_URL: process.env.PUBLIC_APP_URL || "http://127.0.0.1:8443",
              ENABLE_JOBS: "false",
              NOTIFY_PROVIDER: "console",
              COOKIE_SECURE: "false",
              LOGIN_RATE_LIMIT_MAX: "50",
            },
          },
          {
            command: "pnpm preview -- --port 8443 --host 127.0.0.1",
            url: "http://127.0.0.1:8443/login/index.html",
            reuseExistingServer: !process.env.CI,
            timeout: 60_000,
            env: {
              VITE_DEV_PROXY_TARGET: "http://127.0.0.1:3001",
            },
          },
        ],
      }),
});
