/**
 * Client-side copy of the backend validation rules and Epic 1 constants.
 *
 * Source of truth: SwipEat-BE src/config/constants.ts + src/modules/room/room.validation.ts.
 * Keep this file IDENTICAL in behaviour – change both repos in the same sprint task.
 * Use it for instant form feedback only; the backend stays the authority.
 *
 * Every custom issue carries `params.rule` (required | min_length | max_length |
 * charset | format) – map that to a user message, never show `message` raw.
 */
import { z } from 'zod';

// ---------------------------------------------------------------------------
// Constants (API contract §2 + BA decisions of 29 Sep 2026)
// ---------------------------------------------------------------------------

/** Room code: 6 characters, uppercase A–Z and 0–9 (BR-04). */
export const ROOM_CODE_LENGTH = 6;
export const ROOM_CODE_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
export const ROOM_CODE_PATTERN = /^[A-Z0-9]{6}$/;
/** Regenerate the code this many times on a unique-constraint collision before giving up (FR-04). */
export const ROOM_CODE_MAX_RETRIES = 5;

/** A room lives 24 hours from creation and is never extended (BR-06). */
export const ROOM_TTL_HOURS = 24;
/** Capacity including the Host; participants in grace period count (BR-07). */
export const MAX_PARTICIPANTS = 10;

/** Nickname length after normalization, in characters (BR-02). */
export const NICKNAME_MIN_LENGTH = 2;
export const NICKNAME_MAX_LENGTH = 20;
/** Unicode letters, combining marks and numbers, separated by single spaces. */
export const NICKNAME_PATTERN = /^[\p{L}\p{M}\p{N}]+(?: [\p{L}\p{M}\p{N}]+)*$/u;
/**
 * Marks that turn letters/digits into emoji: enclosing marks (keycap U+20E3 in "1️⃣",
 * circle U+20DD) and variation selectors (U+FE0F). Rejected even though they are \p{M}.
 */
export const NICKNAME_FORBIDDEN_PATTERN = /[\p{Me}\p{Variation_Selector}]/u;

/** Reference point label: address or place name shown in the Lobby (BR-03). */
export const REFERENCE_LABEL_MAX_LENGTH = 255;

/** Default reconnect grace period; the server reads GRACE_PERIOD_SECONDS from env (BR-11). */
export const DEFAULT_GRACE_PERIOD_SECONDS = 60;
/** Room expiry job schedule: every minute (node-cron syntax). */
export const EXPIRY_JOB_CRON = '* * * * *';
/** EXPIRED / CLOSED rooms are deleted after this many days (NFR-05). */
export const ENDED_ROOM_RETENTION_DAYS = 7;

/** Random bytes in a participant token (base64url → 43 characters). */
export const PARTICIPANT_TOKEN_BYTES = 32;

// ---------------------------------------------------------------------------
// Validation
// ---------------------------------------------------------------------------

/** Stable rule ids used in `details[].rule`. */
export type ValidationRule = 'required' | 'min_length' | 'max_length' | 'charset' | 'format';

/** trim → collapse internal whitespace to one space → Unicode NFC. */
export function normalizeNickname(input: string): string {
  return input.trim().replace(/\s+/g, ' ').normalize('NFC');
}

/** Key used for case-insensitive uniqueness (`normalized_nickname`). Expects a normalized nickname. */
export function toNormalizedKey(nickname: string): string {
  return nickname.toLocaleLowerCase('vi');
}

/** Length in characters (code points), matching Postgres VARCHAR(n). */
function charLength(value: string): number {
  return [...value].length;
}

export const nicknameSchema = z
  .string({ error: 'Nickname is required.' })
  .transform(normalizeNickname)
  .superRefine((nickname, ctx) => {
    const length = charLength(nickname);
    if (length < NICKNAME_MIN_LENGTH) {
      ctx.addIssue({
        code: 'custom',
        message: `Nickname must be at least ${NICKNAME_MIN_LENGTH} characters.`,
        params: { rule: length === 0 ? 'required' : 'min_length' },
      });
      return;
    }
    if (length > NICKNAME_MAX_LENGTH) {
      ctx.addIssue({
        code: 'custom',
        message: `Nickname must be at most ${NICKNAME_MAX_LENGTH} characters.`,
        params: { rule: 'max_length' },
      });
      return;
    }
    if (!NICKNAME_PATTERN.test(nickname) || NICKNAME_FORBIDDEN_PATTERN.test(nickname)) {
      ctx.addIssue({
        code: 'custom',
        message: 'Nickname may only contain letters, numbers and single spaces.',
        params: { rule: 'charset' },
      });
    }
  });

/** Accepts "ab12cd", " AB12CD " … and outputs "AB12CD". */
export const roomCodeSchema = z
  .string({ error: 'Room code is required.' })
  .transform((code) => code.trim().toUpperCase())
  .superRefine((code, ctx) => {
    if (!ROOM_CODE_PATTERN.test(code)) {
      ctx.addIssue({
        code: 'custom',
        message: 'Room code must be 6 letters or digits.',
        params: { rule: 'format' },
      });
    }
  });

export const referencePointSchema = z.object(
  {
    lat: z
      .number({ error: 'Latitude must be a number.' })
      .min(-90, 'Latitude must be between -90 and 90.')
      .max(90, 'Latitude must be between -90 and 90.'),
    lng: z
      .number({ error: 'Longitude must be a number.' })
      .min(-180, 'Longitude must be between -180 and 180.')
      .max(180, 'Longitude must be between -180 and 180.'),
    label: z
      .string({ error: 'Place label is required.' })
      .trim()
      .min(1, 'Place label is required.')
      .max(
        REFERENCE_LABEL_MAX_LENGTH,
        `Place label must be at most ${REFERENCE_LABEL_MAX_LENGTH} characters.`,
      ),
  },
  { error: 'Reference point is required.' },
);

/** POST /api/v1/rooms */
export const createRoomBodySchema = z.object(
  {
    nickname: nicknameSchema,
    referencePoint: referencePointSchema,
  },
  { error: 'Request body is required.' },
);

/** POST /api/v1/rooms/:roomCode/participants */
export const joinRoomBodySchema = z.object(
  {
    nickname: nicknameSchema,
  },
  { error: 'Request body is required.' },
);

/**
 * DELETE /api/v1/rooms/:roomCode/participants/me
 * The body is optional; `newHostParticipantId` is only needed when a Host
 * leaves while others are connected (checked in the service, not here).
 */
export const leaveRoomBodySchema = z
  .object({
    newHostParticipantId: z.uuid('New host must be a participant id.').optional(),
  })
  .optional()
  .transform((body) => body ?? {});

export type ReferencePoint = z.infer<typeof referencePointSchema>;
export type CreateRoomBody = z.infer<typeof createRoomBodySchema>;
export type JoinRoomBody = z.infer<typeof joinRoomBodySchema>;
export type LeaveRoomBody = z.infer<typeof leaveRoomBodySchema>;
