import type { ParticipantDto, RoomDto } from '../api/types';
import { MAX_PARTICIPANTS, ROOM_TTL_HOURS } from '../lib/validation';

export interface MockParticipant {
  dto: ParticipantDto;
  token: string;
}

export interface MockRoom {
  dto: RoomDto;
  participants: MockParticipant[];
}

/** Mock share links open the current FE origin, including alternate dev ports. */
export function mockShareUrl(roomCode: string): string {
  return `${window.location.origin}/join/${roomCode}`;
}

/** Fresh timestamps keep the examples usable instead of expiring on a fixed date. */
export function createMockFixtures(now = Date.now()): MockRoom[] {
  const names = ['Thy', 'An', 'Bảo', 'Huy', 'Vy', 'Minh', 'Lan', 'Bình', 'Đức', 'Mai'];
  return ['AB12CD', 'FIVE00', 'FULL00', 'CLOSED', 'EXPIRE'].map((roomCode, roomIndex) => {
    const count =
      roomCode === 'FULL00' ? 10 : roomCode === 'FIVE00' ? 5 : roomCode === 'CLOSED' ? 0 : 1;
    const expired = roomCode === 'EXPIRE';
    const createdAt = new Date(now - (expired ? ROOM_TTL_HOURS * 3_600_000 + 60_000 : 60_000));
    const participants: MockParticipant[] = Array.from({ length: count }, (_, index) => ({
      dto: {
        participantId: `00000000-0000-4000-8000-${String(roomIndex * 100 + index + 1).padStart(12, '0')}`,
        nickname: names[index]!,
        role: index === 0 ? 'HOST' : 'GUEST',
        connectionStatus: index === count - 1 && count > 1 ? 'GRACE_PERIOD' : 'CONNECTED',
        joinedAt: new Date(createdAt.getTime() + index * 1000).toISOString(),
      },
      // Development fixtures only; these are not real backend credentials.
      token: `mock-token-${roomCode}-${index + 1}`,
    }));

    return {
      dto: {
        roomCode,
        shareUrl: mockShareUrl(roomCode),
        referencePoint: { lat: 10.7725, lng: 106.658, label: 'HCMUT – 268 Lý Thường Kiệt' },
        status: roomCode === 'CLOSED' ? 'CLOSED' : expired ? 'EXPIRED' : 'ACTIVE',
        maxParticipants: MAX_PARTICIPANTS,
        participantCount: count,
        createdAt: createdAt.toISOString(),
        expiresAt: new Date(createdAt.getTime() + ROOM_TTL_HOURS * 3_600_000).toISOString(),
      },
      participants,
    };
  });
}
