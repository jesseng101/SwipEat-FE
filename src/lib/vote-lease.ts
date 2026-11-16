// Multi-tab editing ownership (E3-T11, BR-26, FR-30, FR-39, VE-16, D-16).
// One tab per participant and round holds the editor lease; every other tab is read-only
// until the user explicitly takes over. Pure module: it never touches the store or the UI.
//
// Preferred mechanism: the Web Locks API (navigator.locks). The editor holds an exclusive
// lock for as long as it edits; the browser releases it when the tab closes or crashes, and
// background-tab timer throttling cannot expire it. Take Over steals the lock and the
// previous editor learns immediately. Without Web Locks the fallback below is used.
//
// Fallback: the lease is a small record in localStorage that the editor renews with a heartbeat. A tab
// that is closed or crashes stops renewing, so its lease expires and another tab may claim it.
// BroadcastChannel (or, without it, a storage message key) makes takeover and SUBMITTED
// immediate; the storage event and the heartbeat are the fallback. The server stays the
// final guard: a stale tab that still submits gets ALREADY_SUBMITTED_CONFLICT.

export const VOTE_LEASE_PREFIX = 'swipeat:vote-lease:';
export const HEARTBEAT_MS = 2_000;
export const LEASE_TTL_MS = 6_000;

export type LeaseRole = 'EDITOR' | 'READ_ONLY';

export interface LeaseState {
  role: LeaseRole;
  /** A SUBMITTED announcement was seen or sent: no tab may edit this round any more. */
  locked: boolean;
  /** False when storage is blocked, so tabs cannot be coordinated (the tab edits alone). */
  coordinated: boolean;
}

export type LeaseChangeReason =
  'ACQUIRED' | 'CONFLICT' | 'TAKE_OVER' | 'TAKEN_OVER' | 'LEASE_EXPIRED' | 'RELEASED' | 'LOCKED';

interface LeaseRecord {
  tabId: string;
  expiresAt: number;
}

type LeaseMessage = { type: 'TAKEOVER' | 'RELEASED' | 'SUBMITTED'; tabId: string; nonce?: string };

/** The slice of navigator.locks used here (LockManager). */
export interface LockManagerLike {
  request(
    name: string,
    options: { mode?: 'exclusive'; ifAvailable?: boolean; steal?: boolean; signal?: AbortSignal },
    callback: (lock: unknown) => Promise<unknown> | unknown,
  ): Promise<unknown>;
}

export interface LeaseChannel {
  post(message: LeaseMessage): void;
  close(): void;
}

/** Everything that touches the browser, injectable so two tabs can be simulated. */
export interface LeaseEnv {
  storage: () => Storage | null;
  now: () => number;
  newTabId: () => string;
  /** Repeating timer; returns a cancel function. */
  every: (fn: () => void, ms: number) => () => void;
  openChannel: (name: string, onMessage: (message: LeaseMessage) => void) => LeaseChannel;
  /** Called when another tab changes localStorage. Returns an unsubscribe function. */
  onStorageEvent: (fn: (key: string | null) => void) => () => void;
  /** Called when this tab is going away. Returns an unsubscribe function. */
  onPageHide: (fn: () => void) => () => void;
  /** Web Locks, or null when the browser has none (the record fallback is used). */
  locks: () => LockManagerLike | null;
}

export interface VoteLeaseOptions {
  participantId: string;
  roundId: string;
  onChange: (state: LeaseState, reason: LeaseChangeReason) => void;
  /** Another tab announced SUBMITTED: lock, clear the draft and show the locked screen. */
  onSubmitted: () => void;
  env?: Partial<LeaseEnv>;
}

export interface VoteLease {
  readonly tabId: string;
  state: () => LeaseState;
  /** Claim the lease if it is free or expired, otherwise start read-only. */
  start: () => LeaseState;
  /** Explicit Take Over: this tab becomes the editor and the previous editor is read-only. */
  takeOver: () => LeaseState;
  /** This tab submitted: tell every tab, lock this one and release the lease. */
  announceSubmitted: () => void;
  stop: () => void;
}

export function voteLeaseKey(participantId: string, roundId: string): string {
  return `${VOTE_LEASE_PREFIX}${participantId}:${roundId}`;
}

function browserStorage(): Storage | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

function defaultEnv(): LeaseEnv {
  return {
    storage: browserStorage,
    now: () => Date.now(),
    newTabId: () =>
      typeof crypto !== 'undefined' && 'randomUUID' in crypto
        ? crypto.randomUUID()
        : `tab-${Date.now()}-${Math.random().toString(36).slice(2)}`,
    every: (fn, ms) => {
      const id = setInterval(fn, ms);
      return () => clearInterval(id);
    },
    openChannel: (name, onMessage) => {
      if (typeof BroadcastChannel !== 'undefined') {
        const channel = new BroadcastChannel(name);
        channel.onmessage = (event: MessageEvent) => onMessage(event.data as LeaseMessage);
        return { post: (m) => channel.postMessage(m), close: () => channel.close() };
      }
      // Fallback: a message key whose change fires the storage event in the other tabs.
      const key = `${name}:message`;
      const listener = (event: StorageEvent) => {
        if (event.key !== key || !event.newValue) return;
        try {
          onMessage(JSON.parse(event.newValue) as LeaseMessage);
        } catch {
          // Ignore a malformed message.
        }
      };
      globalThis.addEventListener?.('storage', listener);
      return {
        post: (m) => {
          try {
            browserStorage()?.setItem(
              key,
              JSON.stringify({ ...m, nonce: `${Date.now()}:${Math.random()}` }),
            );
          } catch {
            // Best effort.
          }
        },
        close: () => globalThis.removeEventListener?.('storage', listener),
      };
    },
    onStorageEvent: (fn) => {
      const listener = (event: StorageEvent) => fn(event.key);
      globalThis.addEventListener?.('storage', listener);
      return () => globalThis.removeEventListener?.('storage', listener);
    },
    onPageHide: (fn) => {
      globalThis.addEventListener?.('pagehide', fn);
      return () => globalThis.removeEventListener?.('pagehide', fn);
    },
    locks: () => {
      try {
        const manager = typeof navigator !== 'undefined' ? navigator.locks : undefined;
        return manager ? (manager as unknown as LockManagerLike) : null;
      } catch {
        return null;
      }
    },
  };
}

function parseRecord(raw: string | null): LeaseRecord | null {
  if (raw === null) return null;
  try {
    const value: unknown = JSON.parse(raw);
    if (
      typeof value === 'object' &&
      value !== null &&
      typeof (value as LeaseRecord).tabId === 'string' &&
      typeof (value as LeaseRecord).expiresAt === 'number'
    ) {
      return value as LeaseRecord;
    }
  } catch {
    // A malformed record is treated as no lease.
  }
  return null;
}

export function createVoteLease(options: VoteLeaseOptions): VoteLease {
  const env: LeaseEnv = { ...defaultEnv(), ...options.env };
  const tabId = env.newTabId();
  const key = voteLeaseKey(options.participantId, options.roundId);
  const channelName = `swipeat:vote-lease-channel:${options.participantId}:${options.roundId}`;

  let current: LeaseState = { role: 'READ_ONLY', locked: false, coordinated: true };
  let started = false;
  let stopped = false;
  let cancelHeartbeat: (() => void) | null = null;
  let channel: LeaseChannel | null = null;
  let offStorage: (() => void) | null = null;
  let offPageHide: (() => void) | null = null;

  function setState(next: Partial<LeaseState>, reason: LeaseChangeReason, force = false) {
    const merged = { ...current, ...next };
    const changed =
      merged.role !== current.role ||
      merged.locked !== current.locked ||
      merged.coordinated !== current.coordinated;
    current = merged;
    // The first state after start() is always reported, so a tab that begins read-only
    // still learns it must show the conflict prompt.
    if (changed || force) options.onChange({ ...current }, reason);
  }

  function read(): { record: LeaseRecord | null; live: boolean } | null {
    const storage = env.storage();
    if (!storage) return null;
    try {
      const record = parseRecord(storage.getItem(key));
      return { record, live: record !== null && record.expiresAt > env.now() };
    } catch {
      return null;
    }
  }

  function write(): boolean {
    const storage = env.storage();
    if (!storage) return false;
    try {
      const record: LeaseRecord = { tabId, expiresAt: env.now() + LEASE_TTL_MS };
      storage.setItem(key, JSON.stringify(record));
      return true;
    } catch {
      return false;
    }
  }

  /** Write the lease and read it back: when two tabs race, the last writer wins. */
  function claim(): boolean {
    if (!write()) return false;
    return read()?.record?.tabId === tabId;
  }

  function degrade(force = false) {
    // Storage is blocked: tabs cannot be coordinated. Keep editing here, never lock the user out.
    setState({ role: 'EDITOR', coordinated: false }, 'ACQUIRED', force);
  }

  /** Re-evaluate ownership from the shared record (heartbeat, storage event, release). */
  function evaluate() {
    if (!started || stopped || current.locked) return;
    const seen = read();
    if (!seen) {
      degrade();
      return;
    }
    if (current.role === 'EDITOR') {
      if (seen.live && seen.record!.tabId !== tabId) {
        setState({ role: 'READ_ONLY', coordinated: true }, 'TAKEN_OVER');
      } else if (!claim()) {
        setState({ role: 'READ_ONLY', coordinated: true }, 'TAKEN_OVER');
      }
      return;
    }
    // Read-only: an expired or released lease has no owner, so claiming it is not a takeover.
    if (!seen.live && claim()) setState({ role: 'EDITOR', coordinated: true }, 'LEASE_EXPIRED');
  }

  function onMessage(message: LeaseMessage) {
    if (stopped || message.tabId === tabId) return;
    if (message.type === 'SUBMITTED') {
      if (current.locked) return;
      setState({ locked: true, role: 'READ_ONLY' }, 'LOCKED');
      abort.abort();
      options.onSubmitted();
      cancelHeartbeat?.();
      cancelHeartbeat = null;
      return;
    }
    if (message.type === 'TAKEOVER') {
      if (!locks && current.role === 'EDITOR') setState({ role: 'READ_ONLY' }, 'TAKEN_OVER');
      return;
    }
    // RELEASED: the editor closed this round; a read-only tab may pick the lease up.
    if (!locks) evaluate();
  }

  function release() {
    const seen = read();
    if (seen?.record?.tabId === tabId) {
      try {
        env.storage()?.removeItem(key);
      } catch {
        // Best effort: the lease expires by itself.
      }
    }
  }

  // ---- Web Locks mode -------------------------------------------------------------------
  const locks = env.locks();
  const lockName = `swipeat:vote-lease-lock:${options.participantId}:${options.roundId}`;
  const abort = new AbortController();
  let holding = false;
  let releaseLock: (() => void) | null = null;

  function isAbort(error: unknown): boolean {
    return typeof error === 'object' && error !== null && (error as Error).name === 'AbortError';
  }

  /** Called once this tab holds the lock; the returned promise keeps the lock until released. */
  function hold(): Promise<void> {
    holding = true;
    return new Promise<void>((resolve) => {
      releaseLock = () => {
        holding = false;
        releaseLock = null;
        resolve();
      };
    });
  }

  function onLockLost() {
    // Stolen by another tab's Take Over (the held request rejects with AbortError).
    const wasHolding = holding;
    holding = false;
    releaseLock = null;
    if (!wasHolding || stopped || current.locked) return;
    setState({ role: 'READ_ONLY', coordinated: true }, 'TAKEN_OVER');
    waitForLock();
  }

  /** Queue for the lock: granted when the editor closes, crashes or submits. */
  function waitForLock() {
    if (!locks || stopped || current.locked) return;
    void locks
      .request(lockName, { mode: 'exclusive', signal: abort.signal }, () => {
        if (stopped || current.locked) return undefined;
        setState({ role: 'EDITOR', coordinated: true }, 'LEASE_EXPIRED');
        return hold();
      })
      .catch((error: unknown) => {
        if (!isAbort(error)) return;
        // Aborted by stop(), or the held lock was stolen.
        if (holding) onLockLost();
      });
  }

  function startWithLocks(manager: LockManagerLike) {
    void manager
      .request(lockName, { mode: 'exclusive', ifAvailable: true }, (lock) => {
        if (stopped) return undefined;
        if (!lock) {
          setState({ role: 'READ_ONLY', coordinated: true }, 'CONFLICT', true);
          return undefined;
        }
        setState({ role: 'EDITOR', coordinated: true }, 'ACQUIRED', true);
        return hold();
      })
      .then(
        () => {
          // Not granted (someone else is editing): wait for it. A granted-and-released
          // request also lands here, and waitForLock() is a no-op once stopped or locked.
          if (!stopped && !holding && !current.locked && current.role === 'READ_ONLY')
            waitForLock();
        },
        (error: unknown) => {
          if (isAbort(error) && holding) onLockLost();
        },
      );
  }

  return {
    tabId,
    state: () => ({ ...current }),

    start() {
      if (started) return { ...current };
      started = true;
      stopped = false;
      channel = env.openChannel(channelName, onMessage);
      if (locks) {
        // The lock is the source of truth: no record, heartbeat or TTL. The first state is
        // reported once the lock request settles.
        startWithLocks(locks);
        return { ...current };
      }
      offStorage = env.onStorageEvent((changedKey) => {
        if (changedKey === key || changedKey === null) evaluate();
      });
      offPageHide = env.onPageHide(() => {
        if (current.role === 'EDITOR') {
          release();
          channel?.post({ type: 'RELEASED', tabId });
        }
      });
      cancelHeartbeat = env.every(evaluate, HEARTBEAT_MS);

      const seen = read();
      if (!seen) {
        degrade(true);
      } else if (seen.live && seen.record!.tabId !== tabId) {
        setState({ role: 'READ_ONLY', coordinated: true }, 'CONFLICT', true);
      } else if (claim()) {
        setState({ role: 'EDITOR', coordinated: true }, 'ACQUIRED', true);
      } else {
        setState({ role: 'READ_ONLY', coordinated: true }, 'CONFLICT', true);
      }
      return { ...current };
    },

    takeOver() {
      if (!started || stopped || current.locked) return { ...current };
      if (locks) {
        channel?.post({ type: 'TAKEOVER', tabId });
        setState({ role: 'EDITOR', coordinated: true }, 'TAKE_OVER');
        void locks
          .request(lockName, { mode: 'exclusive', steal: true }, () => {
            if (stopped || current.locked) return undefined;
            return hold();
          })
          .catch((error: unknown) => {
            if (isAbort(error) && holding) onLockLost();
          });
        return { ...current };
      }
      if (!write()) {
        degrade();
        return { ...current };
      }
      channel?.post({ type: 'TAKEOVER', tabId });
      setState({ role: 'EDITOR', coordinated: true }, 'TAKE_OVER');
      return { ...current };
    },

    announceSubmitted() {
      if (!started || stopped || current.locked) return;
      channel?.post({ type: 'SUBMITTED', tabId });
      release();
      setState({ locked: true, role: 'READ_ONLY' }, 'LOCKED');
      releaseLock?.();
      cancelHeartbeat?.();
      cancelHeartbeat = null;
    },

    stop() {
      if (!started || stopped) return;
      stopped = true;
      if (current.role === 'EDITOR' && !current.locked) {
        release();
        channel?.post({ type: 'RELEASED', tabId });
      }
      cancelHeartbeat?.();
      abort.abort();
      releaseLock?.();
      offStorage?.();
      offPageHide?.();
      channel?.close();
      cancelHeartbeat = offStorage = offPageHide = null;
      channel = null;
    },
  };
}
