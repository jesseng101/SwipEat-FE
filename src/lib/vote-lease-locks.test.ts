import { describe, expect, it } from 'vitest';

import {
  createVoteLease,
  type LeaseChangeReason,
  type LeaseEnv,
  type LeaseState,
  type LockManagerLike,
} from './vote-lease';

const P = '00000000-0000-4000-8000-000000000101';
const R = '11111111-1111-4111-8111-111111111111';

type Request = {
  name: string;
  steal: boolean;
  signal?: AbortSignal;
  callback: (lock: unknown) => Promise<unknown> | unknown;
  resolve: (value: unknown) => void;
  reject: (error: unknown) => void;
};

/** A minimal exclusive LockManager shared by every "tab" of one browser. */
function createLockManager(): LockManagerLike {
  const holders = new Map<string, { release: () => void; abortHolder: (e: unknown) => void }>();
  const queue: Request[] = [];

  const abortError = () => Object.assign(new Error('aborted'), { name: 'AbortError' });

  function grant(request: Request) {
    const { name } = request;
    let release!: () => void;
    const finished = new Promise<void>((resolve) => (release = resolve));
    holders.set(name, {
      release: () => {
        holders.delete(name);
        release();
      },
      abortHolder: (error) => {
        holders.delete(name);
        request.reject(error);
      },
    });
    Promise.resolve(request.callback({ name })).then(
      (value) => {
        // The callback's promise settled: the lock is released.
        if (holders.get(name)) holders.delete(name);
        request.resolve(value);
        release();
        pump(name);
      },
      (error) => request.reject(error),
    );
    void finished;
  }

  function pump(name: string) {
    if (holders.has(name)) return;
    const index = queue.findIndex((r) => r.name === name && !r.signal?.aborted);
    if (index < 0) return;
    grant(queue.splice(index, 1)[0]!);
  }

  return {
    request(name, options, callback) {
      return new Promise((resolve, reject) => {
        const request: Request = {
          name,
          steal: options.steal ?? false,
          signal: options.signal,
          callback,
          resolve,
          reject,
        };
        if (options.steal) {
          holders.get(name)?.abortHolder(abortError());
          grant(request);
          return;
        }
        if (!holders.has(name)) {
          grant(request);
          return;
        }
        if (options.ifAvailable) {
          Promise.resolve(callback(null)).then(resolve, reject);
          return;
        }
        queue.push(request);
        options.signal?.addEventListener('abort', () => {
          const i = queue.indexOf(request);
          if (i >= 0) queue.splice(i, 1);
          reject(abortError());
        });
      });
    },
  };
}

// Lets promise callbacks (lock grants and releases) settle.
const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

function makeTab(name: string, manager: LockManagerLike) {
  const events: Array<{ state: LeaseState; reason: LeaseChangeReason }> = [];
  let submitted = 0;
  const env: Partial<LeaseEnv> = {
    locks: () => manager,
    newTabId: () => name,
    storage: () => null,
    every: () => () => undefined,
    openChannel: () => ({ post: () => undefined, close: () => undefined }),
    onStorageEvent: () => () => undefined,
    onPageHide: () => () => undefined,
  };
  const lease = createVoteLease({
    participantId: P,
    roundId: R,
    env,
    onChange: (state, reason) => events.push({ state, reason }),
    onSubmitted: () => void submitted++,
  });
  return { lease, events, submitted: () => submitted };
}

describe('vote lease with Web Locks', () => {
  it('the first tab becomes the editor and the second starts read-only', async () => {
    const manager = createLockManager();
    const a = makeTab('a', manager);
    const b = makeTab('b', manager);
    a.lease.start();
    await settle();
    b.lease.start();
    await settle();
    expect(a.lease.state().role).toBe('EDITOR');
    expect(a.events[0]).toMatchObject({ reason: 'ACQUIRED', state: { role: 'EDITOR' } });
    expect(b.lease.state().role).toBe('READ_ONLY');
    expect(b.events[0]).toMatchObject({ reason: 'CONFLICT', state: { role: 'READ_ONLY' } });
  });

  it('closing the editor hands the lease to the waiting tab with no click', async () => {
    const manager = createLockManager();
    const a = makeTab('a', manager);
    const b = makeTab('b', manager);
    a.lease.start();
    await settle();
    b.lease.start();
    await settle();
    a.lease.stop();
    await settle();
    expect(b.lease.state().role).toBe('EDITOR');
    expect(b.events.at(-1)?.reason).toBe('LEASE_EXPIRED');
  });

  it('Take Over steals the lock: the previous editor is told at once and waits', async () => {
    const manager = createLockManager();
    const a = makeTab('a', manager);
    const b = makeTab('b', manager);
    a.lease.start();
    await settle();
    b.lease.start();
    await settle();
    b.lease.takeOver();
    await settle();
    expect(b.lease.state().role).toBe('EDITOR');
    expect(a.lease.state().role).toBe('READ_ONLY');
    expect(a.events.at(-1)?.reason).toBe('TAKEN_OVER');
    // The old editor queues again: when the new editor closes, it gets the lease back.
    b.lease.stop();
    await settle();
    expect(a.lease.state().role).toBe('EDITOR');
  });

  it('has no TTL, so a long idle (throttled) editor never loses the lease', async () => {
    const manager = createLockManager();
    const a = makeTab('a', manager);
    const b = makeTab('b', manager);
    a.lease.start();
    await settle();
    b.lease.start();
    await settle();
    // No timer runs in this mode: nothing can expire the editor while it stays open.
    await settle();
    expect(a.lease.state().role).toBe('EDITOR');
    expect(b.lease.state().role).toBe('READ_ONLY');
  });

  it('a submission locks the submitting tab and releases the lock', async () => {
    const manager = createLockManager();
    const a = makeTab('a', manager);
    const b = makeTab('b', manager);
    a.lease.start();
    await settle();
    b.lease.start();
    await settle();
    a.lease.announceSubmitted();
    expect(a.lease.state()).toMatchObject({ locked: true, role: 'READ_ONLY' });
    await settle();
    expect(a.events.at(-1)?.reason).toBe('LOCKED');
  });
});
