import type { RouteObject } from 'react-router-dom';

import { AppLayout } from './components/AppLayout';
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
      { path: '*', element: <NotFoundPage /> },
    ],
  },
];
