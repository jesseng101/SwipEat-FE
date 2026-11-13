import { apiRequest, ApiError, type ApiRequestOptions } from './client';
import {
  acceptedBallotSchema,
  ballotSubmissionSchema,
  myBallotSchema,
  submitBallotBodySchema,
  votingEntrySchema,
  votingStatusSchema,
} from './voting-schemas';
import type { AcceptedBallotDto, SubmitBallotBody } from './types';
import { roomCodeSchema } from '../lib/validation';

// Name-only migration exports, not compatibility with older DTO shapes. T14/T15
// must rebase their consumers onto VotingEntryDto and {roundId, roster, updatedAt}.
// Validation has one implementation.
export * from './voting-schemas';

export class BallotConflictError extends ApiError {
  constructor(readonly acceptedBallot: AcceptedBallotDto | null) {
    super('ALREADY_SUBMITTED_CONFLICT', 'Your accepted vote cannot be replaced.', 409);
  }
}
function path(code: string) {
  // The shared schema trims and uppercases before validating.
  const parsed = roomCodeSchema.safeParse(code);
  if (!parsed.success) throw new ApiError('INVALID_ROOM_CODE', 'Invalid room code.', 400);
  return `/rooms/${encodeURIComponent(parsed.data)}/voting`;
}
async function request<T>(url: string, options: ApiRequestOptions<T>) {
  const timeout = new AbortController();
  const abort = () => timeout.abort();
  if (options.signal?.aborted) abort();
  else options.signal?.addEventListener('abort', abort, { once: true });
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    timeout.abort();
  }, 10_000);
  try {
    return await apiRequest(url, { ...options, signal: timeout.signal });
  } catch (error) {
    if (timedOut && !options.signal?.aborted)
      throw new ApiError(
        options.method === 'POST' ? 'SUBMISSION_UNCONFIRMED' : 'NETWORK_ERROR',
        'The request was not confirmed.',
        0,
      );
    throw error;
  } finally {
    clearTimeout(timer);
    options.signal?.removeEventListener('abort', abort);
  }
}
export const getVoting = async (code: string, token: string, signal?: AbortSignal) =>
  request(path(code), { token, signal, schema: votingEntrySchema });
export const getVotingEntry = getVoting;
export const getVotingStatus = async (code: string, token: string, signal?: AbortSignal) =>
  request(`${path(code)}/status`, { token, signal, schema: votingStatusSchema });
export const getMyBallot = async (code: string, token: string, signal?: AbortSignal) =>
  request(`${path(code)}/ballot/me`, { token, signal, schema: myBallotSchema });
export async function submitBallot(
  code: string,
  token: string,
  body: SubmitBallotBody,
  signal?: AbortSignal,
) {
  const parsed = submitBallotBodySchema.safeParse(body);
  if (!parsed.success) throw new ApiError('VALIDATION_ERROR', 'Check your ballot.', 400);
  try {
    const response = await request(`${path(code)}/ballot`, {
      method: 'POST',
      body: parsed.data,
      token,
      signal,
      schema: ballotSubmissionSchema,
    });
    if (
      response.ballot.roundId !== body.roundId ||
      response.ballot.deckId !== body.deckId ||
      response.ballot.deckVersion !== body.deckVersion
    )
      throw new ApiError(
        'INVALID_RESPONSE',
        'The ballot does not belong to this deck.',
        response.outcome === 'ACCEPTED' ? 201 : 200,
      );
    return response;
  } catch (error) {
    if (error instanceof ApiError && error.code === 'ALREADY_SUBMITTED_CONFLICT') {
      const accepted = acceptedBallotSchema.safeParse(error.acceptedBallot);
      throw new BallotConflictError(
        accepted.success &&
          accepted.data.roundId === body.roundId &&
          accepted.data.deckId === body.deckId &&
          accepted.data.deckVersion === body.deckVersion
          ? accepted.data
          : null,
      );
    }
    throw error;
  }
}
