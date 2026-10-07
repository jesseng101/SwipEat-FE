export type RoomStatus = 'ACTIVE' | 'EXPIRED' | 'CLOSED';

export type ParticipantRole = 'HOST' | 'GUEST';

export type ConnectionStatus = 'CONNECTED' | 'GRACE_PERIOD';

export interface ReferencePoint {
  lat: number;
  lng: number;
  label: string;
}

export interface RoomDto {
  roomCode: string;
  shareUrl: string;
  referencePoint: ReferencePoint;
  status: RoomStatus;
  maxParticipants: number;
  participantCount: number;
  createdAt: string;
  expiresAt: string;
}

export interface RoomPreviewDto {
  roomCode: string;
  referencePoint: ReferencePoint;
  participantCount: number;
  maxParticipants: number;
  expiresAt: string;
}

export interface ParticipantDto {
  participantId: string;
  nickname: string;
  role: ParticipantRole;
  connectionStatus: ConnectionStatus;
  joinedAt: string;
}

export interface SessionDto {
  room: RoomDto;
  participant: ParticipantDto;
  participantToken: string;
}

export type LobbyEventType =
  | 'SNAPSHOT'
  | 'PARTICIPANT_JOINED'
  | 'PARTICIPANT_LEFT'
  | 'PARTICIPANT_TIMED_OUT'
  | 'PARTICIPANT_DISCONNECTED'
  | 'PARTICIPANT_RECONNECTED'
  | 'HOST_CHANGED';

export interface LobbyStateDto {
  room: RoomDto;
  participants: ParticipantDto[];
  lastEvent: {
    type: LobbyEventType;
    participantId?: string;
    nickname?: string;
    // Defined by Epic 1 task H5; the v0.1 contract and BE stub need updating.
    newHostParticipantId?: string;
  };
}

export interface CreateRoomBody {
  nickname: string;
  referencePoint: ReferencePoint;
}

export interface JoinRoomBody {
  nickname: string;
}

export interface LeaveRoomBody {
  newHostParticipantId?: string;
}

export interface RoomPreviewResponse {
  room: RoomPreviewDto;
}

export interface ErrorDetail {
  field: string;
  rule: string;
}

export interface ApiErrorResponse {
  error: {
    code: string;
    message: string;
    details?: ErrorDetail[];
  };
}
