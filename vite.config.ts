import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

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
    // Keep UI timers responsive when the real FE/BE/browser stack runs alongside tests.
    maxWorkers: 2,
    // Deterministic env for tests; no .env file needed in CI.
    env: {
      VITE_API_URL: 'http://localhost:4000',
      VITE_USE_MOCK: 'false',
    },
  },
});
