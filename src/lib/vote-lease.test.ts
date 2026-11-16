import { describe, expect, it, vi } from 'vitest';

import {
  createVoteLease,
  HEARTBEAT_MS,
  LEASE_TTL_MS,
  voteLeaseKey,
  type LeaseChangeReason,
  type LeaseEnv,
  type LeaseState,
  type VoteLease,
} from './vote-lease';

const P = '00000000-0000-4000-8000-000000000101';
const R = '11111111-1111-4111-8111-111111111111';

/** Two or more "tabs" of one browser: shared storage, a shared clock and a shared channel. */
function createBrowser(options: { channels?: boolean } = {}) {
  const useChannels = options.channels ?? true;
  const data = new Map<string, string>();
  let now = 1_000_000;
  const storageListeners = new Map<string, (key: string | null) => void>();
  const pageHideListeners = new Map<string, () => void>();
  const channels: Array<{
    tab: string;
    name: string;
    onMessage: (m: never) => void;
    open: boolean;
  }> = [];

  function tab(name: string) {
    const timers = new Set<() => void>();
    let alive = true;
    const storage = {
      getItem: (k: string) => data.get(k) ?? null,
      setItem: (k: string, v: string) => {
        data.set(k, v);
        for (const [other, fn] of storageListeners) if (other !== name) fn(k);
      },
      removeItem: (k: string) => {
        data.delete(k);
        for (const [other, fn] of storageListeners) if (other !== name) fn(k);
      },
    } as unknown as Storage;
    const env: Partial<LeaseEnv> = {
      storage: () => storage,
      now: () => now,
      newTabId: () => name,
      every: (fn) => {
        timers.add(fn);
        return () => timers.delete(fn);
      },
      openChannel: (channelName, onMessage) => {
        const entry = { tab: name, name: channelName, onMessage: onMessage as never, open: true };
        channels.push(entry);
        return {
          post: (message) => {
            if (!useChannels) return;
            for (const c of channels) {
              if (c.open && c.name === channelName && c.tab !== name) c.onMessage(message as never);
            }
          },
          close: () => {
            entry.open = false;
          },
        };
      },
      onStorageEvent: (fn) => {
        storageListeners.set(name, fn);
        return () => storageListeners.delete(name);
      },
      onPageHide: (fn) => {
        pageHideListeners.set(name, fn);
        return () => pageHideListeners.delete(name);
      },
    };
    const changes: Array<{ state: LeaseState; reason: LeaseChangeReason }> = [];
    const onSubmitted = vi.fn();
    const lease = createVoteLease({
      participantId: P,
      roundId: R,
      env,
      onChange: (state, reason) => changes.push({ state, reason }),
      onSubmitted,
    });
    return {
      lease,
      changes,
      onSubmitted,
      /** One heartbeat of this tab, if it is still running (a crashed tab does not tick). */
      tick: () => {
        if (alive) for (const fn of [...timers]) fn();
      },
      crash: () => {
        alive = false;
      },
      pageHide: () => pageHideListeners.get(name)?.(),
      role: () => lease.state().role,
      reasons: () => changes.map((c) => c.reason),
    };
  }

  return {
    tab,
    data,
    advance: (ms: number) => {
      now += ms;
    },
    record: () => data.get(voteLeaseKey(P, R)),
  };
}

function started(browser: ReturnType<typeof createBrowser>, name: string) {
  const t = browser.tab(name);
  t.lease.start();
  return t;
}

describe('single editor', () => {
  it('the first tab becomes the editor and the second starts read-only', () => {
    const browser = createBrowser();
    const a = started(browser, 'A');
    const b = started(browser, 'B');
    expect(a.role()).toBe('EDITOR');
    expect(a.reasons()).toEqual(['ACQUIRED']);
    expect(b.role()).toBe('READ_ONLY');
    expect(b.reasons()).toEqual(['CONFLICT']);
    expect(JSON.parse(browser.record()!).tabId).toBe('A');
  });

  it('exactly one tab wins when two start at the same moment (last writer wins)', () => {
    const browser = createBrowser();
    const a = browser.tab('A');
    // Between A writing the lease and reading it back, B writes its own.
    const original = a.lease;
    const raceBrowserWrite = () =>
      browser.data.set(voteLeaseKey(P, R), JSON.stringify({ tabId: 'B', expiresAt: 9_999_999 }));
    const racing = createVoteLease({
      participantId: P,
      roundId: R,
      onChange: () => {},
      onSubmitted: () => {},
      env: {
        storage: () =>
          ({
            getItem: (k: string) => browser.data.get(k) ?? null,
            setItem: (k: string, v: string) => {
              browser.data.set(k, v);
              raceBrowserWrite();
            },
            removeItem: (k: string) => void browser.data.delete(k),
          }) as unknown as Storage,
        newTabId: () => 'A',
        every: () => () => {},
        openChannel: () => ({ post: () => {}, close: () => {} }),
        onStorageEvent: () => () => {},
        onPageHide: () => () => {},
      },
    });
    expect(original.tabId).toBe('A');
    expect(racing.start().role).toBe('READ_ONLY');
  });

  it('keeps the lease across heartbeats, well past one TTL', () => {
    const browser = createBrowser();
    const a = started(browser, 'A');
    const b = started(browser, 'B');
    for (let i = 0; i < 10; i += 1) {
      browser.advance(HEARTBEAT_MS);
      a.tick();
      b.tick();
    }
    expect(a.role()).toBe('EDITOR');
    expect(b.role()).toBe('READ_ONLY');
  });

  it('scopes the lease by participant and round', () => {
    const browser = createBrowser();
    started(browser, 'A');
    expect(voteLeaseKey(P, R)).toBe(`swipeat:vote-lease:${P}:${R}`);
    const other = createVoteLease({
      participantId: P,
      roundId: '22222222-2222-4222-8222-222222222222',
      onChange: () => {},
      onSubmitted: () => {},
      env: {
        storage: () =>
          ({
            getItem: (k: string) => browser.data.get(k) ?? null,
            setItem: (k: string, v: string) => void browser.data.set(k, v),
            removeItem: (k: string) => void browser.data.delete(k),
          }) as unknown as Storage,
        newTabId: () => 'C',
        every: () => () => {},
        openChannel: () => ({ post: () => {}, close: () => {} }),
        onStorageEvent: () => () => {},
        onPageHide: () => () => {},
      },
    });
    expect(other.start().role).toBe('EDITOR');
  });
});

describe('explicit Take Over', () => {
  it('makes the second tab the editor and the first read-only immediately', () => {
    const browser = createBrowser();
    const a = started(browser, 'A');
    const b = started(browser, 'B');
    b.lease.takeOver();
    expect(b.role()).toBe('EDITOR');
    expect(b.reasons()).toEqual(['CONFLICT', 'TAKE_OVER']);
    expect(a.role()).toBe('READ_ONLY');
    expect(a.reasons()).toEqual(['ACQUIRED', 'TAKEN_OVER']);
    expect(JSON.parse(browser.record()!).tabId).toBe('B');
  });

  it('still demotes the old editor without BroadcastChannel (storage event)', () => {
    const browser = createBrowser({ channels: false });
    const a = started(browser, 'A');
    const b = started(browser, 'B');
    b.lease.takeOver();
    expect(a.role()).toBe('READ_ONLY');
  });

  it('demotes an editor that missed every event on its next heartbeat', () => {
    const browser = createBrowser({ channels: false });
    const a = started(browser, 'A');
    const b = started(browser, 'B');
    browser.data.set(voteLeaseKey(P, R), JSON.stringify({ tabId: 'B', expiresAt: 9_999_999 }));
    a.tick();
    expect(a.role()).toBe('READ_ONLY');
    expect(b.role()).toBe('READ_ONLY');
  });

  it('can be taken back again (ping-pong keeps a single editor)', () => {
    const browser = createBrowser();
    const a = started(browser, 'A');
    const b = started(browser, 'B');
    b.lease.takeOver();
    a.lease.takeOver();
    expect([a.role(), b.role()]).toEqual(['EDITOR', 'READ_ONLY']);
  });
});

describe('tab close and crash (lease expiry)', () => {
  it('a crashed editor blocks others until its lease expires, then a read-only tab claims it', () => {
    const browser = createBrowser();
    const a = started(browser, 'A');
    const b = started(browser, 'B');
    a.crash();

    browser.advance(LEASE_TTL_MS - 1);
    b.tick();
    expect(b.role()).toBe('READ_ONLY');

    browser.advance(2);
    b.tick();
    expect(b.role()).toBe('EDITOR');
    expect(b.reasons()).toEqual(['CONFLICT', 'LEASE_EXPIRED']);
    expect(JSON.parse(browser.record()!).tabId).toBe('B');
  });

  it('a closed editor releases the lease and the other tab can claim it right away', () => {
    const browser = createBrowser();
    const a = started(browser, 'A');
    const b = started(browser, 'B');
    a.lease.stop();
    expect(b.role()).toBe('EDITOR');
    expect(b.reasons()).toEqual(['CONFLICT', 'LEASE_EXPIRED']);
    expect(JSON.parse(browser.record()!).tabId).toBe('B');
  });

  it('pagehide releases the lease of the editor', () => {
    const browser = createBrowser();
    const a = started(browser, 'A');
    const b = started(browser, 'B');
    a.pageHide();
    expect(b.role()).toBe('EDITOR');
    expect(JSON.parse(browser.record()!).tabId).toBe('B');
  });

  it('a read-only tab closing never touches the editor lease', () => {
    const browser = createBrowser();
    const a = started(browser, 'A');
    const b = started(browser, 'B');
    b.lease.stop();
    b.pageHide();
    expect(a.role()).toBe('EDITOR');
    expect(JSON.parse(browser.record()!).tabId).toBe('A');
  });

  it('treats a malformed or expired record as no lease', () => {
    const browser = createBrowser();
    browser.data.set(voteLeaseKey(P, R), '{not json');
    expect(started(browser, 'A').role()).toBe('EDITOR');

    const second = createBrowser();
    second.data.set(voteLeaseKey(P, R), JSON.stringify({ tabId: 'Z', expiresAt: 1 }));
    expect(started(second, 'A').role()).toBe('EDITOR');
  });
});

describe('SUBMITTED lock (BR-26, FR-39)', () => {
  it('locks every other tab, tells them to clear the draft and frees the lease', () => {
    const browser = createBrowser();
    const a = started(browser, 'A');
    const b = started(browser, 'B');
    const c = started(browser, 'C');
    a.lease.announceSubmitted();

    expect(a.lease.state()).toMatchObject({ role: 'READ_ONLY', locked: true });
    for (const t of [b, c]) {
      expect(t.lease.state()).toMatchObject({ role: 'READ_ONLY', locked: true });
      expect(t.reasons()).toContain('LOCKED');
      expect(t.onSubmitted).toHaveBeenCalledTimes(1);
    }
    expect(a.onSubmitted).not.toHaveBeenCalled();
    expect(browser.record()).toBeUndefined();
  });

  it('a locked tab can no longer take over or claim an expired lease', () => {
    const browser = createBrowser();
    const a = started(browser, 'A');
    const b = started(browser, 'B');
    a.lease.announceSubmitted();

    b.lease.takeOver();
    browser.advance(LEASE_TTL_MS * 2);
    b.tick();
    expect(b.lease.state()).toMatchObject({ role: 'READ_ONLY', locked: true });
    expect(browser.record()).toBeUndefined();
  });

  it('a stale read-only tab is told even when the editor submits in another tab', () => {
    const browser = createBrowser();
    const a = started(browser, 'A');
    const stale = started(browser, 'B');
    stale.lease.takeOver();
    a.lease.announceSubmitted();
    expect(stale.lease.state().locked).toBe(true);
  });
});

describe('SUBMITTED echo', () => {
  it('a tab that is already locked ignores a repeated announcement and does not echo it', () => {
    const browser = createBrowser();
    const a = started(browser, 'A');
    const b = started(browser, 'B');
    a.lease.announceSubmitted();
    // B reacts to the announcement the way the voting page does: it announces too.
    b.lease.announceSubmitted();
    expect(a.onSubmitted).not.toHaveBeenCalled();
    expect(b.onSubmitted).toHaveBeenCalledTimes(1);
  });

  it('a lone editor frees the lease when it closes the round', () => {
    const browser = createBrowser();
    const a = started(browser, 'A');
    a.lease.stop();
    expect(browser.record()).toBeUndefined();
  });
});

describe('storage unavailable (VE-09)', () => {
  it('degrades to a lone editor and never throws', () => {
    const blocked: Partial<LeaseEnv> = {
      storage: () => null,
      every: () => () => {},
      openChannel: () => ({ post: () => {}, close: () => {} }),
      onStorageEvent: () => () => {},
      onPageHide: () => () => {},
    };
    const changes: LeaseState[] = [];
    const lease: VoteLease = createVoteLease({
      participantId: P,
      roundId: R,
      env: blocked,
      onChange: (s) => changes.push(s),
      onSubmitted: () => {},
    });
    expect(lease.start()).toEqual({ role: 'EDITOR', locked: false, coordinated: false });
    expect(() => lease.takeOver()).not.toThrow();
    expect(() => lease.announceSubmitted()).not.toThrow();
    expect(() => lease.stop()).not.toThrow();
  });

  it('a storage that throws on read or write also degrades', () => {
    const lease = createVoteLease({
      participantId: P,
      roundId: R,
      onChange: () => {},
      onSubmitted: () => {},
      env: {
        storage: () =>
          ({
            getItem: () => {
              throw new Error('denied');
            },
            setItem: () => {
              throw new Error('full');
            },
            removeItem: () => {
              throw new Error('denied');
            },
          }) as unknown as Storage,
        every: () => () => {},
        openChannel: () => ({ post: () => {}, close: () => {} }),
        onStorageEvent: () => () => {},
        onPageHide: () => () => {},
      },
    });
    expect(lease.start().coordinated).toBe(false);
    expect(lease.start().role).toBe('EDITOR');
  });
});

describe('lifecycle', () => {
  it('stop is idempotent and silences later events', () => {
    const browser = createBrowser();
    const a = started(browser, 'A');
    const b = started(browser, 'B');
    b.lease.stop();
    b.lease.stop();
    const before = b.changes.length;
    a.lease.announceSubmitted();
    a.lease.stop();
    expect(b.changes.length).toBe(before);
    expect(b.onSubmitted).not.toHaveBeenCalled();
  });

  it('start is idempotent', () => {
    const browser = createBrowser();
    const a = browser.tab('A');
    a.lease.start();
    a.lease.start();
    expect(a.reasons()).toEqual(['ACQUIRED']);
  });
});
