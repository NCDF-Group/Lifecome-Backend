import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['src/**/*.spec.ts'],
    globals: true,
    environment: 'node',
    // Importing the auth module validates the environment straight away, and CI has no .env.
    // Unit tests never reach a real database or sign real tokens, so these placeholders are enough,
    // and they override a local .env so a test run can never point at a real database.
    env: {
      NODE_ENV: 'test',
      DATABASE_URL: 'postgres://test:test@localhost:5432/lifecome_test',
      SESSION_JWT_SECRET: 'test-session-secret-not-for-production',
      STAFF_JWT_SECRET: 'test-staff-secret-not-for-production',
    },
    coverage: {
      provider: 'v8',
      reporter: ['text', 'html'],
      include: ['src/**/*.ts'],
      exclude: ['src/**/*.spec.ts', 'src/main.ts', 'src/db/schema/**', 'src/db/migrate.ts'],
    },
  },
});
