import type { RouteObject } from 'react-router-dom';
import { routes } from '../routes';

// Onboarding tests verify navigation/storage; Lobby loading is covered by its own tests.
export const onboardingRoutes: RouteObject[] = routes.map((route) =>
  route.index
    ? route
    : {
        ...route,
        children: route.children?.map((child) =>
          child.path === '/room/:roomCode' ? { ...child, element: <h1>Lobby</h1> } : child,
        ),
      },
);
