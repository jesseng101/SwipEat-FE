import { http, HttpResponse, type HttpHandler } from 'msw';

import { env } from '../config/env';

const api = (path: string) => `${env.apiUrl}/api/v1${path}`;

/**
 * Mock API used when VITE_USE_MOCK=true and in tests. Every response must be
 * shaped exactly like the API contract (same fields, same error codes).
 */
export const handlers: HttpHandler[] = [
  http.get(api('/health'), () => HttpResponse.json({ status: 'ok' })),
];
