import { describe, expect, it } from 'vitest';

import { env } from '../config/env';

describe('mock API', () => {
  it('answers the health endpoint like the backend', async () => {
    const res = await fetch(`${env.apiUrl}/api/v1/health`);

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: 'ok' });
  });
});
