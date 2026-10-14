import type { RouteObject } from 'react-router-dom';

import { AppLayout } from './components/AppLayout';
import { ContextBoundary } from './components/ContextBoundary';
import { ContextPage } from './pages/ContextPage';
import { CriteriaPage } from './pages/CriteriaPage';
import { GroupStatusPage } from './pages/GroupStatusPage';
import { CreateRoomPage } from './pages/CreateRoomPage';
import { HomePage } from './pages/HomePage';
import { JoinRoomPage } from './pages/JoinRoomPage';
import { LobbyPage } from './pages/LobbyPage';
import { NotFoundPage } from './pages/NotFoundPage';

/** Epic 1 routes. Share links are `<FRONTEND_URL>/join/<ROOMCODE>`. */
export const routes: RouteObject[] = [
  {
    element: <AppLayout />,
    children: [
      { path: '/', element: <HomePage /> },
      { path: '/create', element: <CreateRoomPage /> },
      { path: '/join/:roomCode', element: <JoinRoomPage /> },
      { path: '/room/:roomCode', element: <LobbyPage /> },
      {
        path: '/room/:roomCode',
        element: <ContextBoundary />,
        children: [
          { path: 'criteria', element: <CriteriaPage /> },
          { path: 'status', element: <GroupStatusPage /> },
          { path: 'deck', element: <ContextPage /> },
        ],
      },
      { path: '*', element: <NotFoundPage /> },
    ],
  },
];
