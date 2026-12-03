import type { RouteObject } from 'react-router-dom';

import { AppLayout } from './components/AppLayout';
import { ContextBoundary } from './components/ContextBoundary';
import { RoomConnectionBoundary } from './components/RoomConnectionBoundary';
import { ContextPage } from './pages/ContextPage';
import { CriteriaPage } from './pages/CriteriaPage';
import { GroupStatusPage } from './pages/GroupStatusPage';
import { CreateRoomPage } from './pages/CreateRoomPage';
import { HomePage } from './pages/HomePage';
import { JoinRoomPage } from './pages/JoinRoomPage';
import { LobbyPage } from './pages/LobbyPage';
import { ResultPage } from './pages/ResultPage';
import { NotFoundPage } from './pages/NotFoundPage';
import { VotingSubmittedPage } from './pages/VotingSubmittedPage';
import { VotingPage } from './pages/VotingPage';

/** Epic 1 routes. Share links are `<FRONTEND_URL>/join/<ROOMCODE>`. */
export const routes: RouteObject[] = [
  {
    element: <AppLayout />,
    children: [
      { path: '/', element: <HomePage /> },
      { path: '/create', element: <CreateRoomPage /> },
      { path: '/join/:roomCode', element: <JoinRoomPage /> },
      {
        path: '/room/:roomCode',
        element: <RoomConnectionBoundary />,
        children: [
          { index: true, element: <LobbyPage /> },
          { path: 'vote/submitted', element: <VotingSubmittedPage /> },
          { path: 'result', element: <ResultPage /> },
          { path: 'vote', element: <VotingPage /> },
          {
            element: <ContextBoundary />,
            children: [
              { path: 'criteria', element: <CriteriaPage /> },
              { path: 'status', element: <GroupStatusPage /> },
              { path: 'deck', element: <ContextPage /> },
            ],
          },
        ],
      },
      { path: '*', element: <NotFoundPage /> },
    ],
  },
];
