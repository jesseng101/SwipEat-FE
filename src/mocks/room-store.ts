import { z } from 'zod';

import { participantDtoSchema, participantTokenSchema, roomDtoSchema } from '../api/schemas';
import type {
  CreateRoomBody,
  ErrorDetail,
  JoinRoomBody,
  LeaveRoomBody,
  LobbyStateDto,
  RoomPreviewDto,
  SessionDto,
} from '../api/types';
import {
  MAX_PARTICIPANTS,
  ROOM_CODE_ALPHABET,
  ROOM_CODE_LENGTH,
  ROOM_CODE_MAX_RETRIES,
  ROOM_TTL_HOURS,
  roomCodeSchema,
  toNormalizedKey,
} from '../lib/validation';
import { createMockFixtures, mockShareUrl, type MockParticipant, type MockRoom } from './fixtures';

export const MOCK_ROOMS_STORAGE_KEY = 'swipeat:mock:rooms:v1';
const mockSnapshotSchema = z
  .object({
    version: z.literal(1),
    rooms: z.array(
      z
        .object({
          dto: roomDtoSchema,
          participants: z.array(
            z.object({ dto: participantDtoSchema, token: participantTokenSchema }),
          ),
        })
        .refine((room) => room.dto.participantCount === room.participants.length),
    ),
  })
  .refine(
    (snapshot) =>
      new Set(snapshot.rooms.map((room) => room.dto.roomCode)).size === snapshot.rooms.length,
  );

function browserStorage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export class MockApiError extends Error {
  constructor(
    readonly code: string,
    readonly status: number,
    readonly details?: ErrorDetail[],
    message = Object.hasOwn(mockErrorMessages, code)
      ? mockErrorMessages[code]!
      : mockErrorMessages.INTERNAL_ERROR!,
  ) {
    super(message);
    this.name = 'MockApiError';
  }
}

// Match BE common/errors.ts; UI still selects its own safe copy by error code.
const mockErrorMessages: Record<string, string> = {
  VALIDATION_ERROR: 'Some fields are invalid.',
  INVALID_ROOM_CODE: 'Room code must be 6 letters or digits.',
  INVALID_SESSION: 'Your session is no longer valid. Please join again.',
  NOT_A_PARTICIPANT: 'You are not a participant of this room.',
  NOT_FOUND: 'The requested resource does not exist.',
  ROOM_NOT_FOUND: 'No room was found with this code.',
  ROOM_FULL: 'This room is already full.',
  NICKNAME_TAKEN: 'This nickname is already used in the room. Please choose another one.',
  ROOM_CLOSED: 'This room has been closed.',
  ROOM_EXPIRED: 'This room has expired. Please create a new room to continue.',
  NEW_HOST_REQUIRED: 'Choose a new host before leaving the room.',
  INVALID_NEW_HOST: 'The new host must be a connected member of this room.',
  RATE_LIMITED: 'Too many requests. Please try again later.',
  INTERNAL_ERROR: 'Something went wrong. Please try again.',
  ROOM_CODE_UNAVAILABLE: 'Could not create a room right now. Please try again.',
};

/** Persist mock REST state across reloads; Web Locks serialize requests across same-origin tabs. */
export class MockRoomStore {
  private rooms = new Map<string, MockRoom>();
  private pending: Promise<void> = Promise.resolve();
  private fixtureDatesChecked = false;

  constructor(private storage: Storage | null = browserStorage()) {
    try {
      this.restore();
    } catch {
      // A browser blocking mock persistence can still run REST fixtures in memory.
      this.storage = null;
      this.reset();
    }
  }

  reset(): void {
    this.rooms = new Map(createMockFixtures().map((room) => [room.dto.roomCode, room]));
    this.persist();
    this.fixtureDatesChecked = true;
  }

  private snapshot(): string {
    return JSON.stringify({
      version: 1,
      rooms: [...this.rooms.values()].map((room) => ({
        dto: this.roomDto(room),
        participants: room.participants,
      })),
    });
  }

  private restore(): void {
    if (!this.storage) {
      if (this.rooms.size === 0) this.reset();
      return;
    }
    let raw: string | null;
    try {
      raw = this.storage.getItem(MOCK_ROOMS_STORAGE_KEY);
    } catch {
      // An established persistent store must not silently fork into stale memory state.
      if (this.rooms.size > 0) throw new MockApiError('INTERNAL_ERROR', 500);
      this.storage = null;
      if (this.rooms.size === 0) this.reset();
      return;
    }
    if (raw !== null) {
      try {
        const payload: unknown = JSON.parse(raw);
        const parsed = mockSnapshotSchema.safeParse(payload);
        if (parsed.success) {
          this.rooms = new Map(parsed.data.rooms.map((room) => [room.dto.roomCode, room]));
          return;
        }
      } catch {
        /* A corrupt mock snapshot is replaced with valid fixtures. */
      }
    }
    this.reset();
  }

  private persist(): void {
    if (!this.storage) return;
    try {
      this.storage.setItem(MOCK_ROOMS_STORAGE_KEY, this.snapshot());
    } catch {
      throw new MockApiError('INTERNAL_ERROR', 500);
    }
  }

  private renewExpiredFixtures(): void {
    if (this.fixtureDatesChecked) return;
    const now = Date.now();
    const changed: Array<[MockRoom, string]> = [];
    for (const fixture of createMockFixtures(now)) {
      const room = this.rooms.get(fixture.dto.roomCode);
      if (
        fixture.dto.status === 'ACTIVE' &&
        room?.dto.status === 'ACTIVE' &&
        Date.parse(room.dto.expiresAt) <= now
      ) {
        changed.push([room, room.dto.expiresAt]);
        room.dto.expiresAt = new Date(now + ROOM_TTL_HOURS * 3_600_000).toISOString();
      }
    }
    try {
      // Persist maintenance even if the requested action then returns ROOM_FULL.
      if (changed.length > 0) this.persist();
      this.fixtureDatesChecked = true;
    } catch (error) {
      for (const [room, expiresAt] of changed) room.dto.expiresAt = expiresAt;
      throw error;
    }
  }

  /** Handlers must run through this method so reads, mutations and persistence stay consistent. */
  run<T>(action: () => T | Promise<T>): Promise<T> {
    const work = async (): Promise<T> => {
      this.restore();
      // Run once after page load, under the request lock. User-created rooms still expire.
      this.renewExpiredFixtures();
      const before = this.snapshot();
      try {
        const result = await action();
        this.persist();
        return result;
      } catch (error) {
        const previous = mockSnapshotSchema.parse(JSON.parse(before) as unknown);
        this.rooms = new Map(previous.rooms.map((room) => [room.dto.roomCode, room]));
        throw error;
      }
    };
    const result = this.pending.then(() => {
      if (this.storage && typeof navigator !== 'undefined' && navigator.locks) {
        return navigator.locks.request(MOCK_ROOMS_STORAGE_KEY, work);
      }
      return work();
    });
    // A rejected operation must not prevent the next request from running.
    this.pending = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }

  private normalizedCode(input: string): string {
    const parsed = roomCodeSchema.safeParse(input);
    if (!parsed.success) throw new MockApiError('INVALID_ROOM_CODE', 400);
    return parsed.data;
  }

  private availableRoom(code: string): MockRoom {
    const room = this.rooms.get(code);
    if (!room) throw new MockApiError('ROOM_NOT_FOUND', 404);
    if (room.dto.status === 'CLOSED') throw new MockApiError('ROOM_CLOSED', 410);
    if (room.dto.status === 'EXPIRED' || Date.parse(room.dto.expiresAt) <= Date.now()) {
      throw new MockApiError('ROOM_EXPIRED', 410);
    }
    return room;
  }

  private assertCapacity(room: MockRoom): void {
    if (room.participants.length >= room.dto.maxParticipants)
      throw new MockApiError('ROOM_FULL', 409);
  }

  private authenticatedRoom(
    input: string,
    token: string | null,
  ): {
    room: MockRoom;
    participant: MockParticipant;
  } {
    if (!token) throw new MockApiError('INVALID_SESSION', 401);
    for (const room of this.rooms.values()) {
      const participant = room.participants.find((member) => member.token === token);
      if (participant) {
        if (room.dto.roomCode !== this.normalizedCode(input)) {
          throw new MockApiError('NOT_A_PARTICIPANT', 403);
        }
        this.availableRoom(room.dto.roomCode);
        return { room, participant };
      }
    }
    throw new MockApiError('INVALID_SESSION', 401);
  }

  private roomDto(room: MockRoom) {
    return { ...room.dto, participantCount: room.participants.length };
  }

  create(body: CreateRoomBody): SessionDto {
    let code: string | undefined;
    for (let attempt = 0; attempt < ROOM_CODE_MAX_RETRIES; attempt++) {
      const bytes = crypto.getRandomValues(new Uint8Array(ROOM_CODE_LENGTH));
      const candidate = Array.from(
        bytes,
        (value) => ROOM_CODE_ALPHABET[value % ROOM_CODE_ALPHABET.length],
      ).join('');
      if (!this.rooms.has(candidate) && candidate !== 'NOTFND') {
        code = candidate;
        break;
      }
    }
    if (!code) throw new MockApiError('ROOM_CODE_UNAVAILABLE', 503);

    const now = Date.now();
    const participant: MockParticipant = {
      dto: {
        participantId: crypto.randomUUID(),
        nickname: body.nickname,
        role: 'HOST',
        connectionStatus: 'CONNECTED',
        joinedAt: new Date(now).toISOString(),
      },
      token: `mock-${crypto.randomUUID()}`,
    };
    const room: MockRoom = {
      dto: {
        roomCode: code,
        shareUrl: mockShareUrl(code),
        referencePoint: body.referencePoint,
        status: 'ACTIVE',
        maxParticipants: MAX_PARTICIPANTS,
        participantCount: 1,
        createdAt: new Date(now).toISOString(),
        expiresAt: new Date(now + ROOM_TTL_HOURS * 3_600_000).toISOString(),
      },
      participants: [participant],
    };
    this.rooms.set(code, room);
    return {
      room: this.roomDto(room),
      participant: participant.dto,
      participantToken: participant.token,
    };
  }

  preview(input: string): RoomPreviewDto {
    const room = this.availableRoom(this.normalizedCode(input));
    this.assertCapacity(room);
    return {
      roomCode: room.dto.roomCode,
      referencePoint: room.dto.referencePoint,
      participantCount: room.participants.length,
      maxParticipants: room.dto.maxParticipants,
      expiresAt: room.dto.expiresAt,
    };
  }

  join(input: string, body: JoinRoomBody): SessionDto {
    const room = this.availableRoom(this.normalizedCode(input));
    this.assertCapacity(room);
    if (
      room.participants.some(
        (member) => toNormalizedKey(member.dto.nickname) === toNormalizedKey(body.nickname),
      )
    ) {
      throw new MockApiError('NICKNAME_TAKEN', 409, [{ field: 'nickname', rule: 'unique' }]);
    }
    const participant: MockParticipant = {
      dto: {
        participantId: crypto.randomUUID(),
        nickname: body.nickname,
        role: 'GUEST',
        connectionStatus: 'CONNECTED',
        joinedAt: new Date().toISOString(),
      },
      token: `mock-${crypto.randomUUID()}`,
    };
    room.participants.push(participant);
    return {
      room: this.roomDto(room),
      participant: participant.dto,
      participantToken: participant.token,
    };
  }

  lobby(input: string, token: string | null): LobbyStateDto {
    const { room } = this.authenticatedRoom(input, token);
    return {
      room: this.roomDto(room),
      participants: room.participants
        .map((member) => member.dto)
        .sort((a, b) => {
          if (a.role !== b.role) return a.role === 'HOST' ? -1 : 1;
          return Date.parse(a.joinedAt) - Date.parse(b.joinedAt);
        }),
      lastEvent: { type: 'SNAPSHOT' },
    };
  }

  /** Internal mock auth; responses still expose only the caller's own identity. */
  participantFor(input: string, token: string | null) {
    return this.authenticatedRoom(input, token).participant.dto;
  }

  /** Generation must check availability without rejecting a full room. */
  availableForContext(input: string) {
    return this.roomDto(this.availableRoom(this.normalizedCode(input)));
  }

  leave(input: string, token: string | null, body: LeaveRoomBody): void {
    const { room, participant } = this.authenticatedRoom(input, token);
    if (participant.dto.role === 'HOST') {
      const connected = room.participants.filter(
        (member) => member !== participant && member.dto.connectionStatus === 'CONNECTED',
      );
      if (connected.length === 0) {
        room.dto.status = 'CLOSED';
        room.participants = [];
        return;
      }
      if (!body.newHostParticipantId) {
        throw new MockApiError('NEW_HOST_REQUIRED', 400, [
          { field: 'newHostParticipantId', rule: 'required' },
        ]);
      }
      const successor = connected.find(
        (member) => member.dto.participantId === body.newHostParticipantId,
      );
      if (!successor) {
        throw new MockApiError('INVALID_NEW_HOST', 400, [
          { field: 'newHostParticipantId', rule: 'connected_member' },
        ]);
      }
      successor.dto.role = 'HOST';
    }
    room.participants = room.participants.filter((member) => member !== participant);
  }
}

export const mockRoomStore = new MockRoomStore();
