import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';

import { MOCK_ROOMS_STORAGE_KEY, MockRoomStore } from './room-store';

const body = { nickname: 'Host', referencePoint: { lat: 10.7725, lng: 106.658, label: 'HCMUT' } };

beforeEach(() => localStorage.clear());
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  localStorage.clear();
});

describe('mock room persistence', () => {
  it('persists fixture renewal after a failed first request and does not extend it on every request', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    new MockRoomStore(localStorage);
    vi.setSystemTime(Date.now() + 25 * 3_600_000);
    const reloaded = new MockRoomStore(localStorage);
    await expect(reloaded.run(() => reloaded.preview('FULL00'))).rejects.toMatchObject({
      code: 'ROOM_FULL',
    });
    const snapshot = JSON.parse(localStorage.getItem(MOCK_ROOMS_STORAGE_KEY)!);
    const fullRoom = snapshot.rooms.find(
      (room: { dto: { roomCode: string } }) => room.dto.roomCode === 'FULL00',
    );
    expect(Date.parse(fullRoom.dto.expiresAt)).toBeGreaterThan(Date.now());

    vi.setSystemTime(Date.now() + 25 * 3_600_000);
    await expect(reloaded.run(() => reloaded.preview('FULL00'))).rejects.toMatchObject({
      code: 'ROOM_EXPIRED',
    });
    const reopened = new MockRoomStore(localStorage);
    await expect(reopened.run(() => reopened.preview('FULL00'))).rejects.toMatchObject({
      code: 'ROOM_FULL',
    });
  });

  it('keeps active sample fixtures usable on the next day while retaining full/closed/expired scenarios', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const original = new MockRoomStore(localStorage);
    await original.run(() => original.preview('AB12CD'));
    vi.setSystemTime(Date.now() + 25 * 3_600_000);
    const reloaded = new MockRoomStore(localStorage);

    for (const [code, count] of [
      ['AB12CD', 1],
      ['FIVE00', 5],
      ['FULL00', 10],
    ] as const) {
      const lobby = await reloaded.run(() => reloaded.lobby(code, `mock-token-${code}-1`));
      expect(lobby.room.participantCount).toBe(count);
      expect(Date.parse(lobby.room.expiresAt)).toBeGreaterThan(Date.now());
    }
    await expect(reloaded.run(() => reloaded.preview('AB12CD'))).resolves.toMatchObject({
      participantCount: 1,
    });
    await expect(reloaded.run(() => reloaded.preview('FULL00'))).rejects.toMatchObject({
      code: 'ROOM_FULL',
    });
    await expect(reloaded.run(() => reloaded.preview('CLOSED'))).rejects.toMatchObject({
      code: 'ROOM_CLOSED',
    });
    await expect(reloaded.run(() => reloaded.preview('EXPIRE'))).rejects.toMatchObject({
      code: 'ROOM_EXPIRED',
    });
  });

  it('renews only expired sample deadlines without losing joined sessions, Leave or host transfers', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const store = new MockRoomStore(localStorage);
    const guest = await store.run(() => store.join('AB12CD', { nickname: 'New guest' }));
    const original = await store.run(() => store.lobby('FIVE00', 'mock-token-FIVE00-1'));
    await store.run(() => store.leave('FIVE00', 'mock-token-FIVE00-3', {}));
    await store.run(() =>
      store.leave('FIVE00', 'mock-token-FIVE00-1', {
        newHostParticipantId: original.participants[1]!.participantId,
      }),
    );
    const before = await store.run(() => store.lobby('FIVE00', 'mock-token-FIVE00-2'));
    vi.setSystemTime(Date.now() + 25 * 3_600_000);
    const reloaded = new MockRoomStore(localStorage);

    expect(
      (await reloaded.run(() => reloaded.lobby('AB12CD', guest.participantToken))).participants,
    ).toContainEqual(guest.participant);
    const after = await reloaded.run(() => reloaded.lobby('FIVE00', 'mock-token-FIVE00-2'));
    expect(after.participants).toEqual(before.participants);
    expect(after.room.createdAt).toBe(before.room.createdAt);
    expect(Date.parse(after.room.expiresAt)).toBeGreaterThan(Date.now());
    for (const token of ['mock-token-FIVE00-1', 'mock-token-FIVE00-3']) {
      await expect(reloaded.run(() => reloaded.lobby('FIVE00', token))).rejects.toMatchObject({
        code: 'INVALID_SESSION',
      });
    }
    const anotherTab = new MockRoomStore(localStorage);
    expect(
      (await anotherTab.run(() => anotherTab.lobby('FIVE00', 'mock-token-FIVE00-2'))).room
        .expiresAt,
    ).toBe(after.room.expiresAt);
  });

  it('does not renew user-created rooms or reopen sample rooms closed by Leave', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const store = new MockRoomStore(localStorage);
    const host = await store.run(() => store.create(body));
    await store.run(() => store.leave('AB12CD', 'mock-token-AB12CD-1', {}));
    vi.setSystemTime(Date.now() + 25 * 3_600_000);
    const reloaded = new MockRoomStore(localStorage);

    await expect(reloaded.run(() => reloaded.preview(host.room.roomCode))).rejects.toMatchObject({
      code: 'ROOM_EXPIRED',
    });
    await expect(reloaded.run(() => reloaded.preview('AB12CD'))).rejects.toMatchObject({
      code: 'ROOM_CLOSED',
    });
    await expect(
      reloaded.run(() => reloaded.lobby('AB12CD', 'mock-token-AB12CD-1')),
    ).rejects.toMatchObject({ code: 'INVALID_SESSION' });
  });

  it('restores created rooms and joined sessions after reloading the store', async () => {
    const store = new MockRoomStore(localStorage);
    const host = await store.run(() => store.create(body));
    const guest = await store.run(() => store.join(host.room.roomCode, { nickname: 'An' }));
    const reloaded = new MockRoomStore(localStorage);

    const lobby = await reloaded.run(() =>
      reloaded.lobby(host.room.roomCode, guest.participantToken),
    );
    expect(lobby.room.participantCount).toBe(2);
    expect(lobby.participants.map((participant) => participant.participantId)).toContain(
      host.participant.participantId,
    );
    expect(lobby.participants.map((participant) => participant.participantId)).toContain(
      guest.participant.participantId,
    );
  });

  it('does not resurrect a removed fixture token after reload', async () => {
    const store = new MockRoomStore(localStorage);
    await store.run(() => store.leave('FIVE00', 'mock-token-FIVE00-2', {}));
    const reloaded = new MockRoomStore(localStorage);

    await expect(
      reloaded.run(() => reloaded.lobby('FIVE00', 'mock-token-FIVE00-2')),
    ).rejects.toMatchObject({ code: 'INVALID_SESSION' });
    expect(
      (await reloaded.run(() => reloaded.lobby('FIVE00', 'mock-token-FIVE00-1'))).room
        .participantCount,
    ).toBe(4);
  });

  it('retains host transfers, closed rooms and original expiry times across reloads', async () => {
    const store = new MockRoomStore(localStorage);
    const lobby = await store.run(() => store.lobby('FIVE00', 'mock-token-FIVE00-1'));
    const successor = lobby.participants[1]!;
    await store.run(() =>
      store.leave('FIVE00', 'mock-token-FIVE00-1', {
        newHostParticipantId: successor.participantId,
      }),
    );
    await store.run(() => store.leave('AB12CD', 'mock-token-AB12CD-1', {}));
    const reloaded = new MockRoomStore(localStorage);

    const updated = await reloaded.run(() => reloaded.lobby('FIVE00', 'mock-token-FIVE00-2'));
    expect(updated.participants[0]).toMatchObject({
      participantId: successor.participantId,
      role: 'HOST',
    });
    expect(updated.room.expiresAt).toBe(lobby.room.expiresAt);
    await expect(reloaded.run(() => reloaded.preview('AB12CD'))).rejects.toMatchObject({
      code: 'ROOM_CLOSED',
    });
    await expect(
      reloaded.run(() => reloaded.lobby('AB12CD', 'mock-token-AB12CD-1')),
    ).rejects.toMatchObject({ code: 'INVALID_SESSION' });
  });

  it('rereads state changed by a different store before servicing requests', async () => {
    const firstTab = new MockRoomStore(localStorage);
    const secondTab = new MockRoomStore(localStorage);
    const guest = await firstTab.run(() => firstTab.join('AB12CD', { nickname: 'An' }));
    expect(
      (await secondTab.run(() => secondTab.lobby('AB12CD', guest.participantToken))).room
        .participantCount,
    ).toBe(2);
    await secondTab.run(() => secondTab.leave('AB12CD', guest.participantToken, {}));
    await expect(
      firstTab.run(() => firstTab.lobby('AB12CD', guest.participantToken)),
    ).rejects.toMatchObject({ code: 'INVALID_SESSION' });
  });

  it('serializes requests across stores with browser Web Locks', async () => {
    let queue: Promise<unknown> = Promise.resolve();
    const request = vi.fn((_name: string, work: () => Promise<unknown>) => {
      const result = queue.then(work);
      queue = result.catch(() => undefined);
      return result;
    });
    vi.stubGlobal('navigator', { locks: { request } });
    const firstTab = new MockRoomStore(localStorage);
    const secondTab = new MockRoomStore(localStorage);
    const results = await Promise.allSettled(
      Array.from({ length: 12 }, (_, index) => {
        const tab = index % 2 === 0 ? firstTab : secondTab;
        return tab.run(() => tab.join('AB12CD', { nickname: `Guest ${index + 1}` }));
      }),
    );

    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(9);
    for (const result of results) {
      if (result.status === 'rejected') expect(result.reason).toMatchObject({ code: 'ROOM_FULL' });
    }
    expect(request).toHaveBeenCalledWith(MOCK_ROOMS_STORAGE_KEY, expect.any(Function));
  });

  it('does not break the request queue after a validation/auth failure', async () => {
    const store = new MockRoomStore(localStorage);
    await expect(store.run(() => store.lobby('AB12CD', 'unknown'))).rejects.toMatchObject({
      code: 'INVALID_SESSION',
    });
    await expect(store.run(() => store.preview('AB12CD'))).resolves.toMatchObject({
      participantCount: 1,
    });
  });

  it.each(['broken-json', '{}', '{"version":2,"rooms":[]}'])(
    'replaces corrupt/unsupported snapshots safely: %s',
    (raw) => {
      localStorage.setItem(MOCK_ROOMS_STORAGE_KEY, raw);
      const store = new MockRoomStore(localStorage);
      expect(store.preview('AB12CD').participantCount).toBe(1);
      expect(JSON.parse(localStorage.getItem(MOCK_ROOMS_STORAGE_KEY)!).version).toBe(1);
    },
  );

  it('rolls back a mutation if storage becomes full instead of returning a lost session', async () => {
    const store = new MockRoomStore(localStorage);
    const saved = localStorage.getItem(MOCK_ROOMS_STORAGE_KEY);
    const spy = vi.spyOn(localStorage, 'setItem').mockImplementation(() => {
      throw new DOMException('Quota exceeded', 'QuotaExceededError');
    });

    await expect(store.run(() => store.join('AB12CD', { nickname: 'An' }))).rejects.toMatchObject({
      code: 'INTERNAL_ERROR',
    });
    expect(store.preview('AB12CD').participantCount).toBe(1);
    spy.mockRestore();
    expect(localStorage.getItem(MOCK_ROOMS_STORAGE_KEY)).toBe(saved);
  });

  it('can use memory when the browser blocks storage at initialization', async () => {
    vi.spyOn(localStorage, 'setItem').mockImplementation(() => {
      throw new DOMException('Access denied', 'SecurityError');
    });
    const store = new MockRoomStore(localStorage);
    const session = await store.run(() => store.create(body));
    await expect(
      store.run(() => store.lobby(session.room.roomCode, session.participantToken)),
    ).resolves.toMatchObject({ room: { participantCount: 1 } });
  });

  it('resets mock state without deleting the app session or unrelated storage', () => {
    localStorage.setItem('swipeat:session:AB12CD', 'app-session');
    const store = new MockRoomStore(localStorage);
    store.reset();
    expect(localStorage.getItem('swipeat:session:AB12CD')).toBe('app-session');
  });

  it('does not silently mutate stale memory when storage reads fail after initialization', async () => {
    const store = new MockRoomStore(localStorage);
    const saved = localStorage.getItem(MOCK_ROOMS_STORAGE_KEY);
    const spy = vi.spyOn(localStorage, 'getItem').mockImplementation(() => {
      throw new DOMException('Access denied', 'SecurityError');
    });
    await expect(store.run(() => store.join('AB12CD', { nickname: 'An' }))).rejects.toMatchObject({
      code: 'INTERNAL_ERROR',
    });
    spy.mockRestore();
    expect(localStorage.getItem(MOCK_ROOMS_STORAGE_KEY)).toBe(saved);
    expect((await store.run(() => store.preview('AB12CD'))).participantCount).toBe(1);
  });
});
