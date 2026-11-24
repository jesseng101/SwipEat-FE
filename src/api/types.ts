import type { Epic4ContextState } from './context-schemas';
import type { ResultRoundPhase } from './result-schemas';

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
    // Present on HOST_CHANGED events, as defined in contract v0.2.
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

// ─── EPIC 2 – copied from SwipEat-BE src/modules/context/context.types.ts ─────
// Contract: SwipEat-BE docs/api-contract-epic2.md (v0.4.2). Shared DTOs unchanged from v0.4.0.

export type RoundPhase = ResultRoundPhase;

export type RadiusKm = 1 | 3 | 5 | 10 | 15;
export type Budget = 'NO_PREFERENCE' | 'BUDGET' | 'MODERATE' | 'PREMIUM';
export type PriceLevel = Exclude<Budget, 'NO_PREFERENCE'>;
export type Cuisine =
  | 'VIETNAMESE'
  | 'CHINESE'
  | 'JAPANESE'
  | 'KOREAN'
  | 'THAI'
  | 'INDIAN'
  | 'ITALIAN'
  | 'AMERICAN'
  | 'FAST_FOOD'
  | 'BBQ_HOTPOT'
  | 'CAFE_DESSERT';
export type CuisineSelection = Cuisine | 'NO_PREFERENCE';
export type Dietary = 'VEGETARIAN' | 'VEGAN' | 'HALAL' | 'GLUTEN_FREE';
export type Allergy =
  | 'MILK'
  | 'EGGS'
  | 'FISH'
  | 'CRUSTACEAN_SHELLFISH'
  | 'TREE_NUTS'
  | 'PEANUTS'
  | 'WHEAT'
  | 'SOY'
  | 'SESAME';

// ─── Options (§6.1) ──────────────────────────────────────────────────────────

export interface OptionDto<T> {
  value: T;
  /** English UI text */
  label: string;
}

export interface ContextOptionsDto {
  radiusKm: OptionDto<RadiusKm>[];
  /** NO_PREFERENCE first */
  budget: OptionDto<Budget>[];
  /** NO_PREFERENCE first */
  cuisines: OptionDto<CuisineSelection>[];
  dietary: OptionDto<Dietary>[];
  allergies: OptionDto<Allergy>[];
  maxDeckSize: number;
  minParticipants: number;
  minSubmissions: number;
}

// ─── Criteria – own record only (§6.4–6.6) ───────────────────────────────────

/** Request body of PUT criteria/me (draft) and POST criteria/me/submit. */
export interface CriteriaInput {
  radiusKm: RadiusKm | null;
  budget: Budget | null;
  /** [] = not chosen yet; ["NO_PREFERENCE"] = no preference */
  cuisines: CuisineSelection[];
  /** [] = no dietary constraint */
  dietary: Dietary[];
  /** [] = no allergy */
  allergies: Allergy[];
}

export type CriteriaStatus = 'NOT_STARTED' | 'DRAFT' | 'SUBMITTED';

export interface MyCriteriaDto extends CriteriaInput {
  /** No record = NOT_STARTED */
  status: Exclude<CriteriaStatus, 'NOT_STARTED'>;
  /** +1 on every save; lets tabs ignore stale `criteria:updated` events */
  version: number;
  /** Last successful submit; null while DRAFT */
  submittedAt: string | null;
  updatedAt: string;
}

// ─── Group status – never contains criteria values (§3, §6.7) ────────────────

export interface RoundParticipantStatusDto {
  participantId: string;
  nickname: string;
  role: 'HOST' | 'GUEST';
  criteriaStatus: CriteriaStatus;
  /** EPIC 1 values; UI shows GRACE_PERIOD as "Reconnecting" */
  connectionStatus: 'CONNECTED' | 'GRACE_PERIOD';
}

export type BlockingReason =
  'TOO_FEW_PARTICIPANTS' | 'NOT_ENOUGH_SUBMISSIONS' | 'NO_MATCH_UNCHANGED';

export interface RoundDto {
  roundId?: string;
  previousRoundId?: string | null;
  roomStateVersion?: number;
  roundNo: number;
  phase: RoundPhase;
  startedAt: string;
}

export interface ContextStatusDto {
  round: RoundDto;
  /** Current-round participants only; Host first, then joinedAt ASC */
  participants: RoundParticipantStatusDto[];
  totalCount: number;
  submittedCount: number;
  pendingCount: number;
  canGenerate: boolean;
  /** Host must confirm "Proceed with submitted participants" */
  requiresConfirmation: boolean;
  blockingReason: BlockingReason | null;
}

// ─── Master Deck – Place Card snapshot (§6.10, BA §13) ───────────────────────

export interface DeckPlaceDto {
  /** 1…20 */
  rank: number;
  placeId: string;
  name: string;
  photoUrl: string;
  address: string;
  latitude: number;
  longitude: number;
  cuisineTags: Cuisine[];
  priceLevel: PriceLevel | null;
  /** 0.0–5.0 */
  rating: number | null;
  menuPreview: string;
  menuUrl: string | null;
  dietarySupportTags: Dietary[];
  allergenAccommodationTags: Allergy[];
  /** Estimated straight-line distance, 1 decimal */
  distanceKm: number;
  metadataSource: string;
}

export interface MasterDeckDto {
  roundNo: number;
  generatedAt: string;
  /** Smallest submitted radius (BR-10) */
  effectiveRadiusKm: RadiusKm;
  size: number;
  /** Ordered by rank; a snapshot that never changes after generation */
  places: DeckPlaceDto[];
}

/** Request body of POST deck/generate. */
export interface GenerateDeckBody {
  /** True after the Host confirmed that non-submitted participants leave the round */
  proceedWithSubmittedOnly?: boolean;
}

// ─── Recovery (§6.9) ─────────────────────────────────────────────────────────

export type WaitingReason = 'JOINED_DURING_ROUND' | 'NOT_SUBMITTED_WHEN_PROCEEDED';
/** §3.4 – ROSTER before the Included set is locked; INCLUDED / EXCLUDED after it */
export type RoundParticipation = 'ROSTER' | 'INCLUDED' | 'EXCLUDED' | 'WAITING';

export interface ContextStateDto {
  epic4?: Epic4ContextState | null;
  /** Null = Lobby (no round, or the last one was cancelled) */
  round: RoundDto | null;
  me: {
    participantId: string;
    role: 'HOST' | 'GUEST';
    inRound: boolean;
    /**
     * v0.5.0, null when round = null. Optional until every BE build sends it; screens still
     * derive from inRound and waitingReason.
     */
    participation?: RoundParticipation | null;
    /** Set when round ≠ null and inRound = false */
    waitingReason: WaitingReason | null;
  };
  /** Null when round = null */
  status: ContextStatusDto | null;
  /** Only when inRound and something was saved */
  myCriteria: MyCriteriaDto | null;
  /** Only when inRound and phase = DECK_READY */
  deck: MasterDeckDto | null;
}

// ─── Socket.IO (§8) ──────────────────────────────────────────────────────────

export type ContextEventType =
  | 'CRITERIA_SAVED'
  | 'CRITERIA_SUBMITTED'
  | 'PARTICIPANT_DISCONNECTED'
  | 'PARTICIPANT_RECONNECTED'
  | 'PARTICIPANT_LEFT'
  | 'HOST_CHANGED'
  | 'PENDING_EXCLUDED'
  | 'ROUND_REOPENED'
  | 'DECK_READY';

export interface ContextStatusChangedPayload {
  status: ContextStatusDto;
  lastEvent: {
    type: ContextEventType;
    participantId?: string;
    nickname?: string;
    /** Only for HOST_CHANGED */
    newHostParticipantId?: string;
  };
}

/** Server → client events added by EPIC 2; merged into the lobby ServerToClientEvents when built. */
export interface ContextServerToClientEvents {
  'context:started': (payload: { status: ContextStatusDto }) => void;
  'context:status-changed': (payload: ContextStatusChangedPayload) => void;
  'context:cancelled': (payload: { roundNo: number }) => void;
  /** Sent to `participant:<id>` only */
  'criteria:updated': (payload: { criteria: MyCriteriaDto }) => void;
  'deck:generating': (payload: { roundNo: number }) => void;
  /** Sent to `participant:<id>` of each current-round participant only */
  'deck:ready': (payload: { deck: MasterDeckDto }) => void;
  'deck:no-match': (payload: { status: ContextStatusDto }) => void;
  'deck:failed': (payload: {
    roundNo: number;
    error: { code: 'GENERATION_FAILED' | 'CATALOG_UNAVAILABLE'; message: string };
  }) => void;
}

// ─── EPIC 3 – Voting & Place Snapshots (contract v0.2.1) ─────────────────────

export type VotingParticipantStatus = 'PENDING' | 'SUBMITTED';

export interface ParticipantVoteStatusDto {
  participantId: string;
  displayName: string;
  isHost: boolean;
  status: VotingParticipantStatus;
}

export interface VotingPlaceSnapshotDto {
  placeId: string;
  rank: number;
  name: string;
  photoUrl: string;
  menuPreview: string;
  address: string;
  priceLevel: PriceLevel | null;
  rating: number | null;
  distanceKm: number;
}

export interface VotingEntryDto {
  roundId: string;
  deckId: string;
  deckVersion: number;
  me: { participantId: string };
  places: VotingPlaceSnapshotDto[];
  myStatus: VotingParticipantStatus;
  roster: ParticipantVoteStatusDto[];
}

export type BallotDecision = 'LIKE' | 'PASS';
export interface BallotChoiceDto {
  placeId: string;
  decision: BallotDecision;
}
export interface SubmitBallotBody {
  roundId: string;
  deckId: string;
  deckVersion: number;
  choices: BallotChoiceDto[];
  superLikePlaceId: string | null;
  submissionIdentity?: string | null;
}
export interface AcceptedBallotDto extends Omit<SubmitBallotBody, 'submissionIdentity'> {
  ballotId: string;
  acceptedAt: string;
}
export interface BallotSubmissionDto {
  outcome: 'ACCEPTED' | 'ALREADY_ACCEPTED';
  myStatus: 'SUBMITTED';
  ballot: AcceptedBallotDto;
}
export type MyBallotDto =
  | { roundId: string; myStatus: 'PENDING'; ballot: null }
  | { roundId: string; myStatus: 'SUBMITTED'; ballot: AcceptedBallotDto };
export interface VotingStatusDto {
  roundId: string;
  roster: ParticipantVoteStatusDto[];
  updatedAt: string;
}
export type VotingTerminationReason = 'ELIGIBILITY_LOST' | 'ROUND_CANCELLED' | 'ROUND_ADVANCED';
export interface VotingServerToClientEvents {
  'vote:status-changed': (payload: VotingStatusDto) => void;
  'voting:terminated': (payload: { roundId: string; reason: VotingTerminationReason }) => void;
}
/** Contract §6. Persistence/lease implementation belongs to T10/T11. */
export interface LocalVoteDraft {
  schemaVersion: 1;
  participantId: string;
  roomCode: string;
  roundId: string;
  deckId: string;
  deckVersion: number;
  choices: Record<string, BallotDecision>;
  cursor: number;
  lastAction: { placeId: string; undoable: boolean } | null;
  phase: 'SWIPE' | 'REVIEW';
  superLikePlaceId: string | null;
  updatedAt: string;
}

export type VoteStatusChangedPayload = VotingStatusDto;

export interface VotingTerminatedPayload {
  roundId: string;
  reason: VotingTerminationReason;
}
