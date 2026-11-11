import { StrictMode } from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../api/client';
import * as contextApi from '../api/context';
import * as rooms from '../api/rooms';
import type { ContextStateDto, LobbyStateDto } from '../api/types';
import { env } from '../config/env';
import { saveSession } from '../lib/session';
import * as socketModule from '../lib/socket';
import type { LobbySocket } from '../lib/socket';
import { mockContextStore } from '../mocks/context-store';
import { mockRoomStore } from '../mocks/room-store';
import { routes } from '../routes';
import { useContextStore } from '../stores/context';
import { useLobbyStore } from '../stores/lobby';
import { FakeLobbySocket } from '../test/lobby-socket';

vi.mock('../lib/socket', () => ({ connectLobby: vi.fn() }));

const hostSession = {
  participantId: '00000000-0000-4000-8000-000000000101',
  participantToken: 'mock-token-FIVE00-1',
};

const guestSession = {
  participantId: '00000000-0000-4000-8000-000000000102',
  participantToken: 'mock-token-FIVE00-2',
};

const soloHostSession = {
  participantId: '00000000-0000-4000-8000-000000000001',
  participantToken: 'mock-token-AB12CD-1',
};

let socket: FakeLobbySocket;

beforeAll(() => {
  // jsdom dialog stubs
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', {
    configurable: true,
    value: function (this: HTMLDialogElement) {
      this.open = true;
    },
  });
  Object.defineProperty(HTMLDialogElement.prototype, 'close', {
    configurable: true,
    value: function (this: HTMLDialogElement) {
      this.open = false;
    },
  });
});

beforeEach(() => {
  localStorage.clear();
  mockRoomStore.reset();
  mockContextStore.reset();
  useLobbyStore.getState().reset();
  useContextStore.getState().reset();
  vi.clearAllMocks();
  env.useMock = false;
  socket = new FakeLobbySocket();
  vi.mocked(socketModule.connectLobby).mockReturnValue(socket as unknown as LobbySocket);
});

afterEach(() => {
  vi.restoreAllMocks();
  env.useMock = false;
});

function setup(initialPath: string | { pathname: string; state?: unknown }, strict = false) {
  const router = createMemoryRouter(routes, { initialEntries: [initialPath] });
  const content = <RouterProvider router={router} />;
  return { router, ...render(strict ? <StrictMode>{content}</StrictMode> : content) };
}

describe('Lobby Context Collection Entry State (T11 / US-01 / FR-01..FR-05, VE-01, VE-02, WF-01)', () => {
  it('Host in an insufficient group (<3 participants) sees disabled Start button with reason and Unavailable badge (VE-01)', async () => {
    saveSession('AB12CD', soloHostSession);
    setup('/room/AB12CD');

    expect(await screen.findByRole('heading', { name: 'Participants (1/10)' })).toBeInTheDocument();

    const badge = screen.getByTestId('context-entry-badge');
    expect(badge).toHaveTextContent(/unavailable/i);
    expect(badge).toHaveAttribute('data-state', 'unavailable');

    const startButton = screen.getByTestId('start-context-button');
    expect(startButton).toBeDisabled();
    expect(startButton).toHaveTextContent('Start Context Collection');

    const reason = screen.getByText(
      /at least 3 participants are required to start context collection/i,
    );
    expect(reason).toBeInTheDocument();
    expect(startButton).toHaveAttribute('aria-describedby', 'start-context-reason');

    const spyStart = vi.spyOn(contextApi, 'startContext');
    fireEvent.click(startButton);
    expect(spyStart).not.toHaveBeenCalled();
  });

  it('Host in a sufficient group (>=3 participants) sees enabled Start button with Available badge and navigates on click (FR-01, FR-02)', async () => {
    saveSession('FIVE00', hostSession);
    const { router } = setup('/room/FIVE00');

    expect(await screen.findByRole('heading', { name: 'Participants (5/10)' })).toBeInTheDocument();

    const badge = screen.getByTestId('context-entry-badge');
    await waitFor(() => expect(badge).toHaveAttribute('data-state', 'available'));
    expect(badge).toHaveTextContent(/^available$/i);

    const startButton = screen.getByTestId('start-context-button');
    expect(startButton).toBeEnabled();
    expect(screen.queryByText(/at least 3 participants are required/i)).not.toBeInTheDocument();

    fireEvent.click(startButton);

    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/room/FIVE00/criteria');
    });
    await screen.findByRole('heading', { name: 'Personal criteria' });
    await waitFor(() => expect(useContextStore.getState().recovering).toBe(false));
    expect(router.state.location.pathname).toBe('/room/FIVE00/criteria');
    expect(router.state.historyAction).toBe('REPLACE');
  });

  it('Guest sees waiting message, Available badge, and no Start button (FR-03)', async () => {
    saveSession('FIVE00', guestSession);
    setup('/room/FIVE00');

    expect(await screen.findByRole('heading', { name: 'Participants (5/10)' })).toBeInTheDocument();

    const badge = screen.getByTestId('context-entry-badge');
    expect(badge).toHaveTextContent(/available/i);

    expect(screen.queryByTestId('start-context-button')).not.toBeInTheDocument();
    expect(screen.getByTestId('guest-waiting-message')).toHaveTextContent(
      /waiting for the host to start context collection/i,
    );
  });

  it('Guest in an insufficient group sees Unavailable badge, waiting message, and no Start button', async () => {
    const soloGuestSession = {
      participantId: '00000000-0000-4000-8000-000000000002',
      participantToken: 'mock-token-AB12CD-2',
    };
    saveSession('AB12CD', soloGuestSession);
    const lobbyWithGuest: LobbyStateDto = {
      room: {
        roomCode: 'AB12CD',
        shareUrl: 'http://localhost:5173/join/AB12CD',
        referencePoint: { lat: 10.77, lng: 106.69, label: 'Saigon Centre' },
        status: 'ACTIVE',
        maxParticipants: 10,
        participantCount: 2,
        createdAt: new Date().toISOString(),
        expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
      },
      participants: [
        {
          participantId: soloHostSession.participantId,
          nickname: 'HostUser',
          role: 'HOST',
          connectionStatus: 'CONNECTED',
          joinedAt: '2026-10-22T00:00:00Z',
        },
        {
          participantId: soloGuestSession.participantId,
          nickname: 'GuestUser',
          role: 'GUEST',
          connectionStatus: 'CONNECTED',
          joinedAt: '2026-10-22T00:01:00Z',
        },
      ],
      lastEvent: { type: 'SNAPSHOT' },
    };
    vi.spyOn(rooms, 'getLobby').mockResolvedValue(lobbyWithGuest);
    vi.spyOn(contextApi, 'getContextState').mockResolvedValue({
      round: null,
      me: {
        participantId: soloGuestSession.participantId,
        role: 'GUEST',
        inRound: false,
        waitingReason: null,
      },
      status: null,
      myCriteria: null,
      deck: null,
    });

    setup('/room/AB12CD');

    expect(await screen.findByRole('heading', { name: 'Participants (2/10)' })).toBeInTheDocument();

    const badge = screen.getByTestId('context-entry-badge');
    expect(badge).toHaveTextContent(/unavailable/i);
    expect(screen.queryByTestId('start-context-button')).not.toBeInTheDocument();
    expect(screen.getByTestId('guest-waiting-message')).toBeInTheDocument();
  });

  it('auto-navigates round participants to the criteria form on context:started event (FR-04, FR-05)', async () => {
    saveSession('FIVE00', guestSession);

    const activeRoundState: ContextStateDto = {
      round: { roundNo: 1, phase: 'COLLECTING', startedAt: '2026-10-22T00:00:00Z' },
      me: {
        participantId: guestSession.participantId,
        role: 'GUEST',
        inRound: true,
        waitingReason: null,
      },
      status: {
        round: { roundNo: 1, phase: 'COLLECTING', startedAt: '2026-10-22T00:00:00Z' },
        participants: [
          {
            participantId: hostSession.participantId,
            nickname: 'Host',
            role: 'HOST',
            criteriaStatus: 'NOT_STARTED',
            connectionStatus: 'CONNECTED',
          },
          {
            participantId: guestSession.participantId,
            nickname: 'Guest',
            role: 'GUEST',
            criteriaStatus: 'NOT_STARTED',
            connectionStatus: 'CONNECTED',
          },
        ],
        totalCount: 2,
        submittedCount: 0,
        pendingCount: 2,
        canGenerate: false,
        requiresConfirmation: false,
        blockingReason: null,
      },
      myCriteria: {
        status: 'DRAFT',
        version: 1,
        submittedAt: null,
        updatedAt: '2026-10-22T00:00:00Z',
        radiusKm: null,
        budget: null,
        cuisines: [],
        dietary: [],
        allergies: [],
      },
      deck: null,
    };

    vi.spyOn(contextApi, 'getContextState')
      .mockResolvedValueOnce({
        round: null,
        me: {
          participantId: guestSession.participantId,
          role: 'GUEST',
          inRound: false,
          waitingReason: null,
        },
        status: null,
        myCriteria: null,
        deck: null,
      })
      .mockResolvedValue(activeRoundState);

    const { router } = setup('/room/FIVE00');

    expect(await screen.findByRole('heading', { name: 'Participants (5/10)' })).toBeInTheDocument();

    const statusPayload = {
      round: { roundNo: 1, phase: 'COLLECTING' as const, startedAt: '2026-10-22T00:00:00Z' },
      participants: [
        {
          participantId: hostSession.participantId,
          nickname: 'Host',
          role: 'HOST' as const,
          criteriaStatus: 'NOT_STARTED' as const,
          connectionStatus: 'CONNECTED' as const,
        },
        {
          participantId: guestSession.participantId,
          nickname: 'Guest',
          role: 'GUEST' as const,
          criteriaStatus: 'NOT_STARTED' as const,
          connectionStatus: 'CONNECTED' as const,
        },
      ],
      totalCount: 2,
      submittedCount: 0,
      pendingCount: 2,
      canGenerate: false,
      requiresConfirmation: false,
      blockingReason: null,
    };

    act(() => {
      socket.server('context:started', { status: statusPayload });
    });

    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/room/FIVE00/criteria');
    });
    await screen.findByRole('heading', { name: 'Personal criteria' });
    await waitFor(() => expect(useContextStore.getState().recovering).toBe(false));
    expect(router.state.location.pathname).toBe('/room/FIVE00/criteria');
    expect(router.state.historyAction).toBe('REPLACE');
  });

  it('Late-joining Guest sees session in progress screen and In Progress badge, and does not navigate (WF-01)', async () => {
    saveSession('FIVE00', guestSession);

    const activeRoundState: ContextStateDto = {
      round: { roundNo: 1, phase: 'COLLECTING', startedAt: '2026-10-22T00:00:00Z' },
      me: {
        participantId: guestSession.participantId,
        role: 'GUEST',
        inRound: false,
        waitingReason: 'JOINED_DURING_ROUND',
      },
      status: {
        round: { roundNo: 1, phase: 'COLLECTING', startedAt: '2026-10-22T00:00:00Z' },
        participants: [
          {
            participantId: hostSession.participantId,
            nickname: 'Host',
            role: 'HOST',
            criteriaStatus: 'NOT_STARTED',
            connectionStatus: 'CONNECTED',
          },
        ],
        totalCount: 1,
        submittedCount: 0,
        pendingCount: 1,
        canGenerate: false,
        requiresConfirmation: false,
        blockingReason: null,
      },
      myCriteria: null,
      deck: null,
    };

    vi.spyOn(contextApi, 'getContextState').mockResolvedValue(activeRoundState);

    const { router } = setup('/room/FIVE00');

    expect(await screen.findByRole('heading', { name: 'Participants (5/10)' })).toBeInTheDocument();

    const badge = screen.getByTestId('context-entry-badge');
    expect(badge).toHaveTextContent(/in progress/i);
    expect(badge).toHaveAttribute('data-state', 'in-progress');

    const sessionInProgress = screen.getByTestId('session-in-progress');
    expect(sessionInProgress).toBeInTheDocument();
    expect(sessionInProgress).toHaveTextContent(/session in progress/i);
    expect(sessionInProgress).toHaveTextContent(
      /a round is in progress – you will join the next one/i,
    );
    expect(screen.queryByTestId('view-group-status-button')).not.toBeInTheDocument();

    expect(screen.queryByTestId('start-context-button')).not.toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/room/FIVE00');
  });

  it('renders completed badge and round completed notice when round phase is DECK_READY', async () => {
    saveSession('FIVE00', hostSession);

    const deckReadyState: ContextStateDto = {
      round: { roundNo: 1, phase: 'DECK_READY', startedAt: '2026-10-22T00:00:00Z' },
      me: {
        participantId: hostSession.participantId,
        role: 'HOST',
        inRound: false,
        waitingReason: 'NOT_SUBMITTED_WHEN_PROCEEDED',
      },
      status: {
        round: { roundNo: 1, phase: 'DECK_READY', startedAt: '2026-10-22T00:00:00Z' },
        participants: [],
        totalCount: 0,
        submittedCount: 0,
        pendingCount: 0,
        canGenerate: false,
        requiresConfirmation: false,
        blockingReason: null,
      },
      myCriteria: null,
      deck: null,
    };

    vi.spyOn(contextApi, 'getContextState').mockResolvedValue(deckReadyState);

    setup('/room/FIVE00');

    expect(await screen.findByRole('heading', { name: 'Participants (5/10)' })).toBeInTheDocument();

    const badge = screen.getByTestId('context-entry-badge');
    expect(badge).toHaveTextContent(/completed/i);
    expect(badge).toHaveAttribute('data-state', 'completed');

    const roundCompletedNotice = await screen.findByTestId('round-completed');
    expect(roundCompletedNotice).toBeInTheDocument();
    expect(roundCompletedNotice).toHaveTextContent(/round completed/i);
    expect(roundCompletedNotice).toHaveTextContent(/round completed – you will join the next one/i);
    expect(screen.getByTestId('view-group-status-button')).toBeInTheDocument();
  });

  it('Guest outside the round sees round completed notice and no view status button when phase is DECK_READY', async () => {
    saveSession('FIVE00', guestSession);

    const deckReadyState: ContextStateDto = {
      round: { roundNo: 1, phase: 'DECK_READY', startedAt: '2026-10-22T00:00:00Z' },
      me: {
        participantId: guestSession.participantId,
        role: 'GUEST',
        inRound: false,
        waitingReason: 'JOINED_DURING_ROUND',
      },
      status: {
        round: { roundNo: 1, phase: 'DECK_READY', startedAt: '2026-10-22T00:00:00Z' },
        participants: [],
        totalCount: 0,
        submittedCount: 0,
        pendingCount: 0,
        canGenerate: false,
        requiresConfirmation: false,
        blockingReason: null,
      },
      myCriteria: null,
      deck: null,
    };

    vi.spyOn(contextApi, 'getContextState').mockResolvedValue(deckReadyState);

    setup('/room/FIVE00');

    expect(await screen.findByRole('heading', { name: 'Participants (5/10)' })).toBeInTheDocument();

    const badge = screen.getByTestId('context-entry-badge');
    await waitFor(() => expect(badge).toHaveAttribute('data-state', 'completed'));
    expect(badge).toHaveAttribute('data-state', 'completed');

    const roundCompletedNotice = screen.getByTestId('round-completed');
    expect(roundCompletedNotice).toBeInTheDocument();
    expect(roundCompletedNotice).toHaveTextContent(/round completed/i);
    expect(screen.queryByTestId('view-group-status-button')).not.toBeInTheDocument();
  });

  it('shows safe error message and re-enables button if startContext fails with an API error (VE-01)', async () => {
    saveSession('FIVE00', hostSession);
    vi.spyOn(contextApi, 'startContext').mockRejectedValue(
      new ApiError('NOT_ENOUGH_PARTICIPANTS', 'At least 3 participants are required.', 409),
    );

    setup('/room/FIVE00');

    expect(await screen.findByRole('heading', { name: 'Participants (5/10)' })).toBeInTheDocument();

    const startButton = screen.getByTestId('start-context-button');
    fireEvent.click(startButton);

    expect(await screen.findByRole('alert')).toHaveTextContent(
      /at least 3 participants are required/i,
    );
    expect(startButton).toBeEnabled();
  });

  it('resets starting state and re-enables Start button after 10 s timeout (Must fix 1)', async () => {
    saveSession('FIVE00', hostSession);
    vi.spyOn(contextApi, 'startContext').mockImplementation(
      (_roomCode, _token, signal) =>
        new Promise((_, reject) => {
          signal?.addEventListener('abort', () => {
            reject(new DOMException('This operation was aborted', 'AbortError'));
          });
        }),
    );

    setup('/room/FIVE00');

    expect(await screen.findByRole('heading', { name: 'Participants (5/10)' })).toBeInTheDocument();
    const startButton = screen.getByTestId('start-context-button');
    expect(startButton).toBeEnabled();

    vi.useFakeTimers();
    try {
      fireEvent.click(startButton);

      expect(startButton).toHaveTextContent('Starting context collection…');
      expect(startButton).toBeDisabled();

      await act(async () => {
        await vi.advanceTimersByTimeAsync(10_000);
      });

      expect(screen.getByRole('alert')).toBeInTheDocument();
      expect(startButton).toHaveTextContent('Start Context Collection');
      expect(startButton).toBeEnabled();
    } finally {
      vi.useRealTimers();
    }
  });

  it('handles context:cancelled by resetting to available/unavailable state', async () => {
    saveSession('FIVE00', hostSession);
    setup('/room/FIVE00');

    expect(await screen.findByRole('heading', { name: 'Participants (5/10)' })).toBeInTheDocument();

    act(() => {
      socket.server('context:cancelled', { roundNo: 1 });
    });

    const badge = screen.getByTestId('context-entry-badge');
    await waitFor(() => expect(badge).toHaveAttribute('data-state', 'available'));
  });

  it('Host outside the round sees "View Group Status" action and can navigate to status with view=true (§3.4, §6.9, §10.2)', async () => {
    saveSession('FIVE00', hostSession);

    const activeRoundState: ContextStateDto = {
      round: { roundNo: 1, phase: 'COLLECTING', startedAt: '2026-10-22T00:00:00Z' },
      me: {
        participantId: hostSession.participantId,
        role: 'HOST',
        inRound: false,
        waitingReason: 'JOINED_DURING_ROUND',
      },
      status: {
        round: { roundNo: 1, phase: 'COLLECTING', startedAt: '2026-10-22T00:00:00Z' },
        participants: [
          {
            participantId: guestSession.participantId,
            nickname: 'Guest',
            role: 'GUEST',
            criteriaStatus: 'NOT_STARTED',
            connectionStatus: 'CONNECTED',
          },
        ],
        totalCount: 1,
        submittedCount: 0,
        pendingCount: 1,
        canGenerate: false,
        requiresConfirmation: false,
        blockingReason: null,
      },
      myCriteria: null,
      deck: null,
    };

    vi.spyOn(contextApi, 'getContextState').mockResolvedValue(activeRoundState);

    const { router } = setup('/room/FIVE00');

    expect(await screen.findByRole('heading', { name: 'Participants (5/10)' })).toBeInTheDocument();

    const viewStatusButton = screen.getByTestId('view-group-status-button');
    expect(viewStatusButton).toBeInTheDocument();
    expect(viewStatusButton).toHaveTextContent(/view group status/i);
    expect(viewStatusButton).toHaveAttribute('href', '/room/FIVE00/status?view=true');

    fireEvent.click(viewStatusButton);
    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/room/FIVE00/status');
      expect(router.state.location.search).toBe('?view=true');
    });
  });

  it('stale location.state.contextWaitingReason does not keep Lobby stuck in Session in progress once contextState loads without round', async () => {
    saveSession('FIVE00', hostSession);

    const noRoundState: ContextStateDto = {
      round: null,
      me: {
        participantId: hostSession.participantId,
        role: 'HOST',
        inRound: false,
        waitingReason: null,
      },
      status: null,
      myCriteria: null,
      deck: null,
    };

    vi.spyOn(contextApi, 'getContextState').mockResolvedValue(noRoundState);

    setup({
      pathname: '/room/FIVE00',
      state: { contextWaitingReason: 'JOINED_DURING_ROUND' },
    });

    expect(await screen.findByRole('heading', { name: 'Participants (5/10)' })).toBeInTheDocument();

    expect(screen.queryByTestId('session-in-progress')).not.toBeInTheDocument();
    const badge = screen.getByTestId('context-entry-badge');
    expect(badge).toHaveTextContent(/available/i);
    expect(badge).toHaveAttribute('data-state', 'available');

    const startButton = screen.getByTestId('start-context-button');
    expect(startButton).toBeEnabled();
  });

  it('renders lobby and inline retryable error when getContextState fails to load on initial mount (EPIC 1 resilience)', async () => {
    saveSession('FIVE00', hostSession);
    const getContextStateSpy = vi
      .spyOn(contextApi, 'getContextState')
      .mockRejectedValueOnce(new ApiError('NETWORK_ERROR', 'Network connection failed.', 0));

    setup('/room/FIVE00');

    expect(await screen.findByRole('heading', { name: 'Participants (5/10)' })).toBeInTheDocument();
    expect(screen.getByTestId('context-entry-badge')).toHaveTextContent(/unavailable/i);
    expect(screen.getByTestId('start-context-button')).toBeDisabled();

    const errorBanner = await screen.findByTestId('context-load-error');
    expect(errorBanner).toHaveTextContent(/load the round status/i);
    const retryBtn = screen.getByRole('button', { name: 'Retry round recovery' });
    expect(retryBtn).toBeInTheDocument();

    getContextStateSpy.mockResolvedValueOnce({
      round: null,
      me: {
        participantId: hostSession.participantId,
        role: 'HOST',
        inRound: false,
        waitingReason: null,
      },
      status: null,
      myCriteria: null,
      deck: null,
    });
    fireEvent.click(retryBtn);

    await waitFor(() => {
      expect(screen.queryByTestId('context-load-error')).not.toBeInTheDocument();
      expect(screen.getByTestId('context-entry-badge')).toHaveTextContent(/available/i);
      expect(screen.getByTestId('start-context-button')).toBeEnabled();
    });
  });

  it('disables Start Context Collection button when socket is reconnecting', async () => {
    saveSession('FIVE00', hostSession);
    setup('/room/FIVE00');

    expect(await screen.findByRole('heading', { name: 'Participants (5/10)' })).toBeInTheDocument();

    const startButton = screen.getByTestId('start-context-button');
    expect(startButton).toBeEnabled();

    act(() => {
      socket.server('disconnect');
    });

    expect(startButton).toBeDisabled();
    expect(screen.getByText(/your room membership is kept briefly/i)).toBeInTheDocument();
  });

  it('re-syncs context state on socket sync (reconnect / tab visible)', async () => {
    saveSession('FIVE00', hostSession);
    const getContextStateSpy = vi.spyOn(contextApi, 'getContextState');

    setup('/room/FIVE00');

    expect(await screen.findByRole('heading', { name: 'Participants (5/10)' })).toBeInTheDocument();

    const initialCallCount = getContextStateSpy.mock.calls.length;

    act(() => {
      socket.server('connect');
    });

    expect(getContextStateSpy.mock.calls.length).toBeGreaterThan(initialCallCount);
  });

  it('renders correctly and is usable at 375 px mobile viewport width', async () => {
    window.innerWidth = 375;
    window.innerHeight = 667;
    window.dispatchEvent(new Event('resize'));

    saveSession('FIVE00', hostSession);
    const { container } = setup('/room/FIVE00');

    expect(await screen.findByRole('heading', { name: 'Participants (5/10)' })).toBeInTheDocument();

    const section = container.querySelector('section');
    expect(section).toBeInTheDocument();
    expect(screen.getByTestId('start-context-button')).toBeVisible();
    expect(screen.getByTestId('context-entry-badge')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Leave room' })).toBeVisible();
  });
});
