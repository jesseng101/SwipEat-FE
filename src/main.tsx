import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { RouterProvider, createBrowserRouter } from 'react-router-dom';

import { env } from './config/env';
import { routes } from './routes';
import './index.css';

const router = createBrowserRouter(routes);

/**
 * Starts the MSW worker before the first render so no request slips past the
 * mocks. If the worker cannot start, the app still renders (against the real API).
 */
async function enableMocking(): Promise<void> {
  if (!env.useMock) return;
  try {
    const { worker } = await import('./mocks/browser');
    await worker.start({ onUnhandledRequest: 'bypass' });
  } catch (error) {
    console.error('[SwipEat] Mock API could not start; using the real API instead.', error);
  }
}

void enableMocking().then(() => {
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <RouterProvider router={router} />
    </StrictMode>,
  );
});
