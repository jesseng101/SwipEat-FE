import { z } from 'zod';

const envSchema = z.object({
  // Trailing slash stripped so paths can be appended as `${VITE_API_URL}/api/v1/...`.
  VITE_API_URL: z
    .string()
    .url()
    .default('http://localhost:4000')
    .transform((url) => url.replace(/\/+$/, '')),
  // Off unless explicitly enabled, so a production build never serves mock data.
  VITE_USE_MOCK: z
    .enum(['true', 'false'])
    .default('false')
    .transform((value) => value === 'true'),
});

const parsed = envSchema.safeParse(import.meta.env);
if (!parsed.success) {
  const issues = parsed.error.issues
    .map((issue) => `  - ${issue.path.join('.')}: ${issue.message}`)
    .join('\n');
  throw new Error(`Invalid environment variables:\n${issues}`);
}

export const env = {
  apiUrl: parsed.data.VITE_API_URL,
  useMock: parsed.data.VITE_USE_MOCK,
};
