import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { clearSession, getSession, saveSession, SessionStorageError } from './session';

const session = {
  participantId: '8b0caaaa-1111-4111-8111-111111111111',
  participantToken: 'opaque-token',
};
const key = 'swipeat:session:AB12CD';

beforeEach(() => localStorage.clear());
afterEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
});

describe('room session storage', () => {
  it('saves the session under the exact contract key and normalizes the code', () => {
    saveSession(' ab12cd ', session);

    expect(localStorage.getItem(key)).toBe(JSON.stringify(session));
    expect(getSession('AB12CD')).toEqual(session);
    expect(getSession(' ab12cd ')).toEqual(session);
  });

  it('returns null for an absent session', () => {
    expect(getSession('AB12CD')).toBeNull();
  });

  it('isolates room sessions and clears only the requested room', () => {
    const other = {
      participantId: '8b0caaaa-2222-4222-8222-222222222222',
      participantToken: 'other-token',
    };
    saveSession('AB12CD', session);
    saveSession('EF34GH', other);

    expect(clearSession(' ab12cd ')).toBe(true);
    expect(getSession('AB12CD')).toBeNull();
    expect(getSession('EF34GH')).toEqual(other);
  });

  it('can clear an already absent session', () => {
    expect(clearSession('AB12CD')).toBe(true);
  });

  it('overwrites an old session when the participant joins again', () => {
    saveSession('AB12CD', session);
    const replacement = {
      participantId: '8b0caaaa-3333-4333-8333-333333333333',
      participantToken: 'new-token',
    };
    saveSession('AB12CD', replacement);

    expect(getSession('AB12CD')).toEqual(replacement);
  });

  it('reads storage changes made by another tab without a cached session', () => {
    saveSession('AB12CD', session);
    expect(getSession('AB12CD')).toEqual(session);

    localStorage.removeItem(key);
    expect(getSession('AB12CD')).toBeNull();
  });

  it.each([
    'not-json',
    'null',
    '[]',
    '{}',
    JSON.stringify({ participantId: 'participant-1' }),
    JSON.stringify({ participantId: 123, participantToken: 'token' }),
    JSON.stringify({ participantId: 'participant-1', participantToken: '' }),
    JSON.stringify({ participantId: '   ', participantToken: 'token' }),
    JSON.stringify({ participantId: 'participant-1', participantToken: '   ' }),
  ])('discards invalid stored data without crashing: %s', (raw) => {
    localStorage.setItem(key, raw);
    saveSession('EF34GH', session);

    expect(getSession('AB12CD')).toBeNull();
    expect(localStorage.getItem(key)).toBeNull();
    expect(getSession('EF34GH')).toEqual(session);
  });

  it('stores and returns only the two session fields', () => {
    const withExtras = { ...session, nickname: 'An', role: 'HOST', sessionTokenHash: 'hash' };
    saveSession('AB12CD', withExtras);
    expect(JSON.parse(localStorage.getItem(key)!)).toEqual(session);

    localStorage.setItem(key, JSON.stringify(withExtras));
    expect(getSession('AB12CD')).toEqual(session);
  });

  it('rejects invalid save input without overwriting an existing session', () => {
    saveSession('AB12CD', session);

    expect(() => saveSession('AB12CD', { ...session, participantToken: '' })).toThrow(TypeError);
    expect(getSession('AB12CD')).toEqual(session);
  });

  it('reports write failures instead of pretending the session was saved', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('Quota exceeded', 'QuotaExceededError');
    });

    expect(() => saveSession('AB12CD', session)).toThrow(SessionStorageError);
    expect(localStorage.getItem(key)).toBeNull();
  });

  it('returns null if storage reads are blocked', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new DOMException('Access denied', 'SecurityError');
    });

    expect(getSession('AB12CD')).toBeNull();
  });

  it('returns false if clearing storage is blocked', () => {
    vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => {
      throw new DOMException('Access denied', 'SecurityError');
    });

    expect(clearSession('AB12CD')).toBe(false);
  });

  it('still returns null for corrupt data when cleanup fails', () => {
    localStorage.setItem(key, 'broken-json');
    vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => {
      throw new DOMException('Access denied', 'SecurityError');
    });

    expect(getSession('AB12CD')).toBeNull();
  });

  it.each([
    { participantId: 'not-a-uuid', participantToken: 'valid-token' },
    { participantId: '8b0caaaa-1111-4111-8111-111111111111', participantToken: 'token\nvalue' },
    { participantId: '8b0caaaa-1111-4111-8111-111111111111', participantToken: 'token value' },
    { participantId: '8b0caaaa-1111-4111-8111-111111111111', participantToken: 'token\u0000value' },
    { participantId: '8b0caaaa-1111-4111-8111-111111111111', participantToken: 'token\u0100value' },
  ])('rejects corrupt identities/tokens before the session reaches API calls: %j', (payload) => {
    localStorage.setItem(key, JSON.stringify(payload));
    expect(getSession('AB12CD')).toBeNull();
    expect(localStorage.getItem(key)).toBeNull();
    expect(() => saveSession('AB12CD', payload)).toThrow(TypeError);
  });
});
