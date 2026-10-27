import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

const workerLimit = process.env.VITEST_MAX_WORKERS?.trim();
const maxWorkers = workerLimit ? Number(workerLimit) : undefined;
if (maxWorkers !== undefined && (!Number.isSafeInteger(maxWorkers) || maxWorkers < 1)) {
  throw new Error('VITEST_MAX_WORKERS must be a positive integer when set.');
}

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    port: 5173,
    strictPort: true,
  },
  test: {
    environment: 'jsdom',
    setupFiles: ['./src/test/setup.ts'],
    include: ['src/**/*.test.{ts,tsx}', 'e2e/**/*.test.{ts,tsx}'],
    // Optional for real-stack runs; otherwise keep Vitest's default concurrency.
    maxWorkers,
    // Deterministic env for tests; no .env file needed in CI.
    env: {
      VITE_API_URL: 'http://localhost:4000',
      VITE_USE_MOCK: 'false',
    },
  },
});
