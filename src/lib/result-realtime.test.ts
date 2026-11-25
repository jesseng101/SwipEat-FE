import { beforeEach, afterEach, describe, it, expect, vi } from 'vitest';
import * as resultApi from '../api/result';
import * as contextApi from '../api/context';
import { stateFixture } from '../test/context-fixtures';
import type { LobbySocket } from './socket';
import { useResultStore } from '../stores/result';
import { watchResult } from './result-realtime';
vi.mock('../config/env', () => ({ env: { useMock: false } }));
const result = { roundId: 'r1', roomStateVersion: 4, phase: 'VOTING' } as const;
function context(version = 4, roundId = 'r1') {
  const base = stateFixture();
  return {
    ...base,
    round: { ...base.round!, roundId, roomStateVersion: version, phase: 'VOTING' as const },
  };
}
let observers: Array<ReturnType<typeof watchResult>>;
beforeEach(() => {
  observers = [];
});
afterEach(() => {
  observers.forEach((observer) => observer.stop());
  vi.restoreAllMocks();
});
describe('result REST pair verification', () => {
  it('reads a mismatched pair one more time before publishing', async () => {
    const read = vi.spyOn(resultApi, 'getRoundResult').mockResolvedValue(result);
    vi.spyOn(contextApi, 'getContextState')
      .mockResolvedValueOnce(context(3))
      .mockResolvedValue(context());
    const apply = vi.fn();
    observers.push(watchResult('FIVE00', 'token', undefined, apply));
    await vi.waitFor(() => expect(apply).toHaveBeenCalledOnce());
    expect(read).toHaveBeenCalledTimes(2);
    expect(apply.mock.calls[0]![1].round.roomStateVersion).toBe(4);
  });
  it('does not publish when the retry is still inconsistent', async () => {
    vi.spyOn(resultApi, 'getRoundResult').mockResolvedValue(result);
    vi.spyOn(contextApi, 'getContextState').mockResolvedValue(context(3));
    const apply = vi.fn();
    observers.push(watchResult('FIVE00', 'token', undefined, apply));
    await vi.waitFor(() => expect(useResultStore.getState().error).toBe('ROUND_CHANGED'));
    expect(apply).not.toHaveBeenCalled();
  });
  it('deduplicates stale events and leaves the room socket connected on cleanup', async () => {
    const listeners = new Map<string, (data: unknown) => void>();
    const socket = {
      connected: true,
      on: vi.fn((name: string, fn: (data: unknown) => void) => listeners.set(name, fn)),
      off: vi.fn(),
      disconnect: vi.fn(),
    } as unknown as LobbySocket;
    const read = vi.spyOn(resultApi, 'getRoundResult').mockResolvedValue(result);
    vi.spyOn(contextApi, 'getContextState').mockResolvedValue(context());
    const apply = vi.fn();
    const observer = watchResult('FIVE00', 'token', socket, apply);
    observers.push(observer);
    await vi.waitFor(() => expect(apply).toHaveBeenCalledOnce());
    listeners.get('round:resolved')?.({ roundId: 'old', roomStateVersion: 3 });
    expect(read).toHaveBeenCalledOnce();
    observer.stop();
    expect(socket.disconnect).not.toHaveBeenCalled();
  });
});
