import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';
import { Agent as HttpsAgent } from 'node:https';

const workerLimit = process.env.VITEST_MAX_WORKERS?.trim();
const maxWorkers = workerLimit ? Number(workerLimit) : undefined;
if (maxWorkers !== undefined && (!Number.isSafeInteger(maxWorkers) || maxWorkers < 1)) {
  throw new Error('VITEST_MAX_WORKERS must be a positive integer when set.');
}

// Optional: serve the app against a deployed backend without CORS trouble (E3-T17). Set
// DEV_PROXY_TARGET=https://swipeat-be-staging.onrender.com and VITE_API_URL=http://localhost:5173;
// /api and /socket.io are forwarded and the Origin is rewritten to the staging frontend.
const proxyTarget = process.env.DEV_PROXY_TARGET?.trim();
const proxyOrigin = process.env.DEV_PROXY_ORIGIN?.trim() || 'https://swipeat-staging.vercel.app';
// The dev proxy speaks HTTP/1.1, including the WebSocket upgrade. Advertise that
// protocol and reuse authenticated TLS connections instead of repeated handshakes.
// Certificate verification stays enabled; local HTTP backends need no HTTPS agent.
const proxyAgent =
  proxyTarget && new URL(proxyTarget).protocol === 'https:'
    ? new HttpsAgent({ keepAlive: true, ALPNProtocols: ['http/1.1'] })
    : undefined;
const proxy = proxyTarget
  ? Object.fromEntries(
      ['/api', '/socket.io'].map((path) => [
        path,
        {
          target: proxyTarget,
          changeOrigin: true,
          ws: true,
          agent: proxyAgent,
          configure: (p: {
            on: (
              event: string,
              cb: (req: { setHeader: (k: string, v: string) => void }) => void,
            ) => void;
          }) => {
            p.on('proxyReq', (req) => req.setHeader('origin', proxyOrigin));
            p.on('proxyReqWs', (req) => req.setHeader('origin', proxyOrigin));
          },
        },
      ]),
    )
  : undefined;

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    port: 5173,
    strictPort: true,
    proxy,
    // Playwright writes HTML trace resources here while the app is running.
    // Watching them would reload the application in the middle of a real flow.
    watch: { ignored: ['**/artifacts/**'] },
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
      // Epic 3 tests opt in explicitly; staging's build flag must not alter Epic 2 assertions.
      VITE_ENABLE_EPIC3_VOTING: 'false',
    },
  },
});
