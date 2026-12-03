import { create } from 'zustand';
import { mergeVoteRosters } from '../lib/vote-roster';
import { isCompleteBallot } from '../lib/voting-ballot';
import { isTransientVotingError, votingErrorState } from '../lib/voting-errors';
import type {
  AcceptedBallotDto,
  BallotDecision,
  LocalVoteDraft,
  VotingEntryDto,
  VotingStatusDto,
  VotingTerminationReason,
} from '../api/types';

export type VotingPhase =
  | 'ROUND_RECONCILING'
  | 'ROUND_ENDED'
  | 'LOADING'
  | 'SWIPE'
  | 'REVIEW'
  | 'CONFIRM'
  | 'SUBMITTING'
  | 'UNCONFIRMED'
  | 'SUBMITTED'
  | 'ERROR'
  | 'TERMINATED'
  | 'READ_ONLY';
export interface VotingScope {
  id?: string;
  roomCode: string;
  participantId: string;
}
interface VotingState {
  scope: VotingScope | null;
  phase: VotingPhase;
  entry: VotingEntryDto | null;
  choices: Record<string, BallotDecision>;
  cursor: number;
  lastAction: LocalVoteDraft['lastAction'];
  superLikePlaceId: string | null;
  roster: VotingStatusDto['roster'];
  updatedAt: string | null;
  acceptedBallot: AcceptedBallotDto | null;
  error: string | null;
  termination: VotingTerminationReason | string | null;
  recovering: boolean;
  reconnecting: boolean;
  readOnly: boolean;
  draftStorageUnavailable: boolean;
  checkingSubmission: boolean;
  submissionConflict: boolean;
  activate: (scope: VotingScope) => void;
  recover: (scope: VotingScope, entry: VotingEntryDto, status?: VotingStatusDto) => void;
  status: (scope: VotingScope, snapshot: VotingStatusDto) => void;
  accept: (scope: VotingScope, ballot?: AcceptedBallotDto) => void;
  terminate: (scope: VotingScope, reason: string) => void;
  /** Background read failure; never completes or fails an in-flight POST. */
  fail: (scope: VotingScope, code: string, httpStatus?: number) => void;
  /** T13 calls this only when its submit request has failed or timed out. */
  submitFailed: (scope: VotingScope, code: string, httpStatus?: number) => void;
  setConnection: (scope: VotingScope, reconnecting: boolean, recovering: boolean) => void;
  /** Local transitions only; UI gestures belong to T09, disk persistence/lease to T10/T11. */
  choose: (placeId: string, decision: BallotDecision) => void;
  undo: () => void;
  toggle: (placeId: string) => void;
  superLike: (placeId: string | null) => void;
  confirm: () => void;
  cancelConfirm: () => void;
  submitting: () => void;
  setReadOnly: (value: boolean) => void;
  reset: () => void;
}
const privateEmpty = {
  choices: {},
  cursor: 0,
  lastAction: null,
  superLikePlaceId: null,
  acceptedBallot: null,
};
const empty = {
  ...privateEmpty,
  scope: null,
  phase: 'LOADING' as VotingPhase,
  entry: null,
  roster: [],
  updatedAt: null,
  error: null,
  termination: null,
  recovering: false,
  reconnecting: false,
  readOnly: false,
  draftStorageUnavailable: false,
  checkingSubmission: false,
  submissionConflict: false,
};
export function createVotingStore() {
  return create<VotingState>((set, get) => ({
    ...empty,
    activate: (scope) => set({ ...empty, scope }),
    reset: () => set(empty),
    recover: (scope, incoming, snapshot) => {
      const current = get();
      if (
        current.scope !== scope ||
        ['TERMINATED', 'ROUND_RECONCILING', 'ROUND_ENDED'].includes(current.phase) ||
        incoming.me.participantId !== scope.participantId ||
        (snapshot && snapshot.roundId !== incoming.roundId)
      )
        return;
      const entry = structuredClone(incoming);
      const sameDeck =
        current.entry?.roundId === entry.roundId &&
        current.entry.deckId === entry.deckId &&
        current.entry.deckVersion === entry.deckVersion;
      if (sameDeck && JSON.stringify(current.entry!.places) !== JSON.stringify(entry.places)) {
        // Drop the poisoned snapshot too. Keeping it would make every retry compare
        // against the old places and fail forever, even after the server is consistent.
        set({
          ...privateEmpty,
          entry: null,
          roster: [],
          updatedAt: null,
          phase: 'ERROR',
          error: 'DECK_INVALID',
        });
        return;
      }
      const locked = entry.myStatus === 'SUBMITTED' || (sameDeck && current.phase === 'SUBMITTED');
      // Entry has no timestamp. Once ordered status is known, an entry alone must
      // never replace membership. Apply recovery's status and entry atomically so
      // a socket event received during the REST reads remains authoritative.
      const stale =
        sameDeck &&
        current.updatedAt !== null &&
        (!snapshot || Date.parse(snapshot.updatedAt) < Date.parse(current.updatedAt));
      let roster = stale
        ? current.roster
        : sameDeck
          ? mergeVoteRosters(current.roster, snapshot?.roster ?? entry.roster)
          : (snapshot?.roster ?? entry.roster);
      const mine = roster.find((p) => p.participantId === scope.participantId);
      const submitted = locked || mine?.status === 'SUBMITTED';
      if (submitted)
        roster = roster.map((p) =>
          p.participantId === scope.participantId ? { ...p, status: 'SUBMITTED' as const } : p,
        );
      // An in-flight or unconfirmed POST keeps its phase whatever the ownership flag says: a
      // reconnect must not turn an uncertain submission into an editable or read-only screen.
      const keepUncertain =
        sameDeck && !submitted && ['SUBMITTING', 'UNCONFIRMED'].includes(current.phase);
      set({
        entry: { ...entry, roster, myStatus: submitted ? 'SUBMITTED' : 'PENDING' },
        roster,
        ...(sameDeck
          ? {}
          : { ...privateEmpty, submissionConflict: false, checkingSubmission: false }),
        updatedAt: stale
          ? current.updatedAt
          : (snapshot?.updatedAt ?? (sameDeck ? current.updatedAt : null)),
        ...(submitted
          ? { ...privateEmpty, acceptedBallot: sameDeck ? current.acceptedBallot : null }
          : {}),
        phase: submitted
          ? 'SUBMITTED'
          : keepUncertain
            ? current.phase
            : current.readOnly
              ? 'READ_ONLY'
              : !sameDeck
                ? 'SWIPE'
                : ['LOADING', 'ERROR'].includes(current.phase)
                  ? current.cursor === entry.places.length
                    ? 'REVIEW'
                    : 'SWIPE'
                  : current.phase,
        error: keepUncertain && current.phase === 'UNCONFIRMED' ? current.error : null,
      });
    },
    status: (scope, snapshot) => {
      const current = get();
      if (
        current.scope !== scope ||
        ['TERMINATED', 'ROUND_RECONCILING', 'ROUND_ENDED'].includes(current.phase) ||
        snapshot.roundId !== current.entry?.roundId ||
        (current.updatedAt !== null &&
          Date.parse(snapshot.updatedAt) < Date.parse(current.updatedAt))
      )
        return;
      const roster = mergeVoteRosters(current.roster, snapshot.roster);
      const mine = roster.find((p) => p.participantId === scope.participantId);
      set({ roster, entry: { ...current.entry!, roster }, updatedAt: snapshot.updatedAt });
      if (mine?.status === 'SUBMITTED') get().accept(scope);
    },
    accept: (scope, ballot) => {
      const current = get();
      if (
        current.scope !== scope ||
        ['TERMINATED', 'ROUND_RECONCILING', 'ROUND_ENDED'].includes(current.phase) ||
        !current.entry ||
        (ballot &&
          (ballot.roundId !== current.entry.roundId ||
            ballot.deckId !== current.entry.deckId ||
            ballot.deckVersion !== current.entry.deckVersion))
      )
        return;
      if (
        ballot &&
        (ballot.choices.length !== current.entry.places.length ||
          current.entry.places.some((p) => !ballot.choices.some((c) => c.placeId === p.placeId)))
      ) {
        if (current.phase === 'SUBMITTING') get().submitFailed(scope, 'INVALID_RESPONSE');
        else get().fail(scope, 'INVALID_RESPONSE');
        return;
      }
      set({
        ...privateEmpty,
        checkingSubmission: false,
        submissionConflict: current.submissionConflict,
        phase: 'SUBMITTED',
        error: null,
        acceptedBallot: ballot ?? current.acceptedBallot,
        entry: { ...current.entry, myStatus: 'SUBMITTED' },
        roster: current.roster.map((p) =>
          p.participantId === scope.participantId ? { ...p, status: 'SUBMITTED' } : p,
        ),
      });
    },
    terminate: (scope, reason) => {
      if (get().scope === scope)
        set({
          ...privateEmpty,
          entry: null,
          roster: [],
          updatedAt: null,
          phase: 'TERMINATED',
          termination: reason,
          error: null,
          recovering: false,
          reconnecting: false,
        });
    },
    fail: (scope, error, httpStatus) => {
      if (
        get().scope !== scope ||
        ['TERMINATED', 'SUBMITTED', 'ROUND_RECONCILING', 'ROUND_ENDED'].includes(get().phase)
      )
        return;
      if (votingErrorState(error) === 'TERMINATED') {
        get().terminate(scope, error);
        return;
      }
      // Only transient background errors preserve the active phase. Invalid
      // deck/round/response errors block further local mutations until recovery.
      set({
        error,
        ...((get().phase === 'UNCONFIRMED' && error === 'INVALID_RESPONSE') ||
        (get().entry && isTransientVotingError(error, httpStatus))
          ? {}
          : { phase: 'ERROR' as const }),
      });
    },
    submitFailed: (scope, error, httpStatus) => {
      const current = get();
      if (current.scope !== scope || current.phase !== 'SUBMITTING') return;
      if (votingErrorState(error) === 'TERMINATED') {
        get().terminate(scope, error);
        return;
      }
      // Preserve choices, cursor and Super Like. A later authoritative acceptance
      // still locks the vote; uncertain delivery never implies rejection/acceptance.
      const uncertain =
        isTransientVotingError(error, httpStatus) ||
        ['INVALID_RESPONSE', 'ALREADY_SUBMITTED_CONFLICT'].includes(error);
      set({
        error,
        phase: uncertain
          ? 'UNCONFIRMED'
          : error === 'INVALID_BALLOT'
            ? current.readOnly
              ? 'READ_ONLY'
              : 'REVIEW'
            : 'ERROR',
      });
    },
    setConnection: (scope, reconnecting, recovering) => {
      if (get().scope === scope && get().phase !== 'TERMINATED') set({ reconnecting, recovering });
    },
    choose: (placeId, decision) => {
      const s = get();
      if (
        s.phase !== 'SWIPE' ||
        s.recovering ||
        s.reconnecting ||
        !['LIKE', 'PASS'].includes(decision) ||
        s.entry?.places[s.cursor]?.placeId !== placeId
      )
        return;
      const cursor = s.cursor + 1;
      set({
        choices: { ...s.choices, [placeId]: decision },
        cursor,
        phase: cursor === s.entry.places.length ? 'REVIEW' : 'SWIPE',
        lastAction: cursor === s.entry.places.length ? null : { placeId, undoable: true },
      });
    },
    undo: () => {
      const s = get();
      if (
        s.phase !== 'SWIPE' ||
        s.recovering ||
        s.reconnecting ||
        !s.lastAction?.undoable ||
        s.cursor < 1 ||
        s.entry?.places[s.cursor - 1]?.placeId !== s.lastAction.placeId
      )
        return;
      const choices = { ...s.choices };
      delete choices[s.lastAction.placeId];
      set({ choices, cursor: s.cursor - 1, lastAction: null });
    },
    toggle: (placeId) => {
      const s = get();
      if (
        s.phase !== 'REVIEW' ||
        s.readOnly ||
        s.recovering ||
        s.reconnecting ||
        !s.entry?.places.some((p) => p.placeId === placeId) ||
        !s.choices[placeId]
      )
        return;
      const decision = s.choices[placeId] === 'LIKE' ? 'PASS' : 'LIKE';
      set({
        choices: { ...s.choices, [placeId]: decision },
        superLikePlaceId:
          decision === 'PASS' && s.superLikePlaceId === placeId ? null : s.superLikePlaceId,
      });
    },
    superLike: (placeId) => {
      const s = get();
      if (
        s.phase === 'REVIEW' &&
        !s.readOnly &&
        !s.recovering &&
        !s.reconnecting &&
        (placeId === null ||
          (s.entry?.places.some((p) => p.placeId === placeId) && s.choices[placeId] === 'LIKE'))
      )
        set({ superLikePlaceId: placeId });
    },
    confirm: () => {
      const s = get();
      if (
        s.phase === 'REVIEW' &&
        !s.readOnly &&
        !s.recovering &&
        !s.reconnecting &&
        s.entry &&
        s.cursor === s.entry.places.length &&
        isCompleteBallot(s.entry, s.choices, s.superLikePlaceId)
      )
        set({ phase: 'CONFIRM' });
    },
    cancelConfirm: () => {
      if (get().phase === 'CONFIRM') set({ phase: 'REVIEW' });
    },
    submitting: () => {
      const s = get();
      if (
        s.phase === 'CONFIRM' &&
        !s.readOnly &&
        !s.recovering &&
        !s.reconnecting &&
        s.entry &&
        isCompleteBallot(s.entry, s.choices, s.superLikePlaceId)
      )
        set({ phase: 'SUBMITTING', error: null });
    },
    setReadOnly: (value) => {
      const s = get();
      if (['SUBMITTED', 'TERMINATED', 'ROUND_RECONCILING', 'ROUND_ENDED'].includes(s.phase)) return;
      // A blocking ERROR must not be unlocked (or hidden) by an ownership change, and an in-flight
      // or unconfirmed POST must not change phase. The flag is kept: if the request fails,
      // submitFailed() returns to READ_ONLY instead of an editable REVIEW (two tabs editing),
      // and recover() applies the flag once the error is resolved.
      if (['ERROR', 'SUBMITTING', 'UNCONFIRMED'].includes(s.phase)) {
        set({ readOnly: value });
        return;
      }
      set({
        readOnly: value,
        phase: !s.entry
          ? s.phase
          : value
            ? 'READ_ONLY'
            : s.cursor === s.entry.places.length
              ? 'REVIEW'
              : 'SWIPE',
      });
    },
  }));
}
export type VotingStore = ReturnType<typeof createVotingStore>;
export const useVotingStore = createVotingStore();
