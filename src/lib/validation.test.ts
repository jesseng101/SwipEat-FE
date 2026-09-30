import { describe, expect, it } from 'vitest';
import type { z } from 'zod';

import {
  MAX_PARTICIPANTS,
  NICKNAME_MAX_LENGTH,
  NICKNAME_MIN_LENGTH,
  createRoomBodySchema,
  joinRoomBodySchema,
  nicknameSchema,
  normalizeNickname,
  referencePointSchema,
  roomCodeSchema,
  toNormalizedKey,
} from './validation';

// Same cases as the backend tests – if one fails here, the FE copy has drifted.

function ruleOf(result: z.ZodSafeParseResult<unknown>): string | undefined {
  if (result.success) return undefined;
  const issue = result.error.issues[0];
  const params =
    issue && 'params' in issue ? (issue.params as { rule?: string } | undefined) : undefined;
  return params?.rule ?? issue?.code;
}

describe('constants match the BA decisions', () => {
  it('uses the agreed limits', () => {
    expect([NICKNAME_MIN_LENGTH, NICKNAME_MAX_LENGTH, MAX_PARTICIPANTS]).toEqual([2, 20, 10]);
  });
});

describe('nickname', () => {
  it('normalizes spaces and Unicode', () => {
    expect(normalizeNickname('  Bảo   Nguyễn ')).toBe('Bảo Nguyễn');
    expect(normalizeNickname('Ba\u0309o')).toBe('Bảo');
  });

  it('gives "bẢO" and "Bảo" the same uniqueness key', () => {
    expect(toNormalizedKey(normalizeNickname('bẢO'))).toBe(
      toNormalizedKey(normalizeNickname('Bảo')),
    );
  });

  it.each([
    ['An', true],
    ['a'.repeat(20), true],
    ['A', false],
    ['a'.repeat(21), false],
    ['Bảo 😀', false],
    ['An!', false],
  ])('%j valid = %s', (input, valid) => {
    expect(nicknameSchema.safeParse(input).success).toBe(valid);
  });

  it.each([
    ['', 'required'],
    ['A', 'min_length'],
    ['a'.repeat(21), 'max_length'],
    ['😀😀', 'charset'],
  ])('%j fails with rule %s (drives the error message)', (input, rule) => {
    expect(ruleOf(nicknameSchema.safeParse(input))).toBe(rule);
  });
});

describe('room code', () => {
  it('trims and upper-cases', () => {
    expect(roomCodeSchema.parse(' ab12cd ')).toBe('AB12CD');
  });

  it.each(['AB 2CD', 'AB12C', 'AB12CDE', 'AB-2CD'])('rejects %j', (input) => {
    expect(ruleOf(roomCodeSchema.safeParse(input))).toBe('format');
  });
});

describe('request bodies', () => {
  const point = { lat: 10.77, lng: 106.66, label: 'HCMUT' };

  it('accepts a valid create-room body', () => {
    expect(createRoomBodySchema.parse({ nickname: ' Thy ', referencePoint: point })).toEqual({
      nickname: 'Thy',
      referencePoint: point,
    });
  });

  it('flags the reference point fields', () => {
    expect(referencePointSchema.safeParse({ ...point, lat: 200 }).error?.issues[0]?.path).toEqual([
      'lat',
    ]);
    expect(referencePointSchema.safeParse({ lat: 10, lng: 106 }).error?.issues[0]?.path).toEqual([
      'label',
    ]);
  });

  it('validates the join body nickname', () => {
    expect(joinRoomBodySchema.safeParse({ nickname: 'A' }).error?.issues[0]?.path).toEqual([
      'nickname',
    ]);
  });
});
