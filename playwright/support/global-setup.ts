import { API_URL } from './env';

/**
 * A staging backend on a free plan sleeps when idle, and the first request can take about a
 * minute. Wake it up once so the first scenario does not time out.
 */
export default async function globalSetup(): Promise<void> {
  const url = `${API_URL}/api/v1/health`;
  const started = Date.now();
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(90_000) });
      if (response.ok) {
        console.log(`Backend ready (${url}) after ${Math.round((Date.now() - started) / 1000)} s`);
        return;
      }
    } catch {
      // try again
    }
  }
  throw new Error(`The backend did not answer at ${url}. Start it, or set E2E_API_URL.`);
}
