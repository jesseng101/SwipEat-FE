import { test, expect } from '../support/fixtures';
import { API_URL, PRESETS } from '../support/env';
import { OPEN_CRITERIA, type Room, type Participant } from '../support/room';
import { reachVoting, submitVote, swipeClick } from '../support/voting';
import { votingEntrySchema } from '../../src/api/voting-schemas';
import { roundResultSchema, committedResultSchema } from '../../src/api/result-schemas';
import { contextStateSchema } from '../../src/api/context-schemas';

// Mask the entire private voting surface in failure images; automatic recordings are off.
test.afterEach(async ({ browser }, info) => {
  if (info.status === info.expectedStatus) return;
  let index = 0;
  for (const context of browser.contexts())
    for (const page of context.pages()) {
      if (page.isClosed()) continue;
      const screenshot = await page
        .screenshot({
          mask: [
            page.getByTestId('voting-page'),
            page.getByTestId('ballot-review'),
            page.getByTestId('swipe-deck'),
          ],
        })
        .catch(() => null);
      if (screenshot)
        await info.attach(`participant-${++index}`, { body: screenshot, contentType: 'image/png' });
    }
});

async function read(person: Participant, code: string, path: string): Promise<unknown> {
  const { participantToken } = await person.session(code);
  const response = await person.context.request.get(`${API_URL}/api/v1/rooms/${code}/${path}`, {
    headers: { Authorization: `Bearer ${participantToken}` },
  });
  // Never include tokens or ballot JSON in assertion messages or console output.
  expect(response.status()).toBe(200);
  return response.json();
}
const deck = async (person: Participant, code: string) =>
  votingEntrySchema.parse(await read(person, code, 'voting'));
const result = async (person: Participant, code: string) =>
  roundResultSchema.parse(await read(person, code, 'round/result'));
async function vote(person: Participant, code: string, liked: Set<string>, submit = true) {
  const entry = await deck(person, code);
  for (const place of entry.places) {
    await swipeClick(
      person.page.getByTestId(liked.has(place.placeId) ? 'swipe-like' : 'swipe-pass'),
    );
  }
  await expect(person.page.getByTestId('ballot-review')).toBeVisible();
  if (submit) await submitVote(person);
}
async function sameResult(room: Room, method: 'DIRECT_SCORE' | 'ROULETTE' | 'NONE') {
  for (const person of room.everyone)
    await expect(person.page.locator('#result-title')).toBeVisible();
  const all = await Promise.all(
    room.everyone.map(async (person) => {
      await expect
        .poll(async () => (await result(person, room.code)).phase)
        .toMatch(/RESOLVED|NO_POSITIVE/);
      return committedResultSchema.parse(await result(person, room.code));
    }),
  );
  expect(new Set(all.map((r) => r.resultId)).size).toBe(1);
  expect(new Set(all.map((r) => r.winnerPlaceId)).size).toBe(1);
  expect(all.every((r) => r.method === method)).toBe(true);
  return all[0]!;
}
const roomOptions = { host: 'Thy', guests: ['Bao', 'An'], preset: PRESETS.hcmut1 };

test('auto-finalize: all clients see the same direct persisted result', async ({ openRoom }) => {
  const room = await openRoom(roomOptions);
  await reachVoting(room);
  const first = (await deck(room.host, room.code)).places[0]!.placeId;
  for (const person of room.everyone) await vote(person, room.code, new Set([first]));
  const committed = await sameResult(room, 'DIRECT_SCORE');
  expect(committed.winnerPlaceId).toBe(first);
  expect(committed.trigger).toBe('ALL_SUBMITTED');
  expect(committed.acceptedVoterCount).toBe(3);
});

test('tie roulette: only tied candidates, Skip and animation agree, refresh never replays', async ({
  openRoom,
}) => {
  const room = await openRoom(roomOptions);
  await reachVoting(room);
  const ids = (await deck(room.host, room.code)).places.slice(0, 2).map((p) => p.placeId);
  expect(ids.length).toBe(2);
  for (const person of room.everyone) await vote(person, room.code, new Set(ids));
  await Promise.all(
    [room.host, room.guests[0]!].map(async (person) => {
      const wheel = person.page.getByRole('region', { name: 'Tie roulette' });
      await expect(wheel.locator('ol li')).toHaveCount(2);
      await person.page.getByRole('button', { name: 'Skip animation' }).click();
    }),
  );
  const committed = await sameResult(room, 'ROULETTE');
  expect(committed.tiedTopPlaceIds).toEqual(ids);
  for (const person of room.everyone) {
    await expect(person.page.getByText(/^Winning venue:/)).toBeVisible();
    const context = contextStateSchema.parse(await read(person, room.code, 'context/state'));
    await expect(
      person.page.getByText(
        `Winning venue: ${context.epic4!.resultPresentation!.winnerPlace!.name}`,
      ),
    ).toBeVisible();
    await person.page.reload();
    await expect(person.page.getByText(/^Winning venue:/)).toBeVisible();
    await expect(person.page.getByRole('button', { name: 'Skip animation' })).toHaveCount(0);
    expect(
      committedResultSchema.parse(await result(person, room.code)).resultId === committed.resultId,
    ).toBe(true);
  }
});

test('Force Finish 2/3: pending reviewer sees WF-06 and cannot submit', async ({ openRoom }) => {
  const room = await openRoom(roomOptions);
  await reachVoting(room);
  const first = (await deck(room.host, room.code)).places[0]!.placeId;
  const pending = room.guests[1]!;
  await vote(pending, room.code, new Set([first]), false);
  for (const person of [room.host, room.guests[0]!])
    await vote(person, room.code, new Set([first]));
  await room.host.page.getByRole('button', { name: 'Force Finish', exact: true }).click();
  await room.host.page.getByRole('button', { name: 'Force Finish Now' }).click();
  await expect(pending.page.getByTestId('round-ended')).toContainText('Voting has ended');
  await expect(
    pending.page.getByRole('button', { name: /Submit Vote|Confirm Submit|Retry/ }),
  ).toHaveCount(0);
  await pending.page.getByRole('link', { name: 'View result' }).click();
  const committed = await sameResult(room, 'DIRECT_SCORE');
  expect(committed.trigger).toBe('HOST_FORCE_FINISH');
  expect(committed.acceptedVoterCount).toBe(2);
  for (const person of room.everyone)
    await expect(person.page.getByText('Counted 2 of 3 votes')).toBeVisible();
});

test('Abandon 1/3: cancellation returns everyone to Lobby and clears old drafts', async ({
  openRoom,
}) => {
  const room = await openRoom(roomOptions);
  await reachVoting(room);
  const entry = await deck(room.host, room.code);
  await vote(room.guests[1]!, room.code, new Set(), false);
  await vote(room.guests[0]!, room.code, new Set());
  // The Host's progress arrives over realtime. A confirmation opened on a stale count is
  // disabled by design ("The vote counts changed"), so reopen it until it reflects the votes.
  const dialog = room.host.page.getByRole('dialog');
  await expect(async () => {
    await room.host.page
      .getByRole('button', { name: 'Abandon voting', exact: true })
      .click({ timeout: 3_000 });
    await expect(dialog).toContainText('No winner will be chosen.', { timeout: 3_000 });
    const confirm = dialog.getByRole('button', { name: 'Abandon voting', exact: true });
    if (!(await confirm.isEnabled())) {
      await room.host.page.keyboard.press('Escape');
      throw new Error('vote counts changed while the confirmation was open');
    }
    await confirm.click({ timeout: 3_000 });
  }).toPass({ timeout: 30_000 });
  for (const person of room.everyone) {
    await expect(person.page).toHaveURL(new RegExp(`/room/${room.code}$`));
    const snapshot = await result(person, room.code);
    expect(snapshot.phase).toBe('CANCELLED');
    expect('resultId' in snapshot).toBe(false);
    const { participantId } = await person.session(room.code);
    expect(
      await person.page.evaluate(
        (key) => localStorage.getItem(key),
        `swipeat:vote-draft:${participantId}:${entry.roundId}`,
      ),
    ).toBeNull();
    await person.page.reload();
    await expect(person.page.getByTestId('ballot-review')).toHaveCount(0);
  }
  await expect(room.host.lobby.startButton).toBeEnabled();
});

test('all Pass: No Positive has no winner or wheel and offers rematch', async ({ openRoom }) => {
  const room = await openRoom(roomOptions);
  await reachVoting(room);
  for (const person of room.everyone) await vote(person, room.code, new Set());
  const committed = await sameResult(room, 'NONE');
  expect(committed.phase).toBe('NO_POSITIVE');
  expect(committed.winnerPlaceId).toBeNull();
  for (const person of room.everyone) {
    await expect(
      person.page.getByRole('heading', { name: 'No venue received a Like' }),
    ).toBeVisible();
    await expect(person.page.getByRole('button', { name: 'Skip animation' })).toHaveCount(0);
  }
  await expect(room.guests[0]!.page.getByRole('button', { name: 'Request Rematch' })).toBeVisible();
});

test('rematch: request and Host accept create one fresh round excluding the entire old deck', async ({
  openRoom,
}) => {
  const room = await openRoom(roomOptions);
  await reachVoting(room);
  const previous = await deck(room.host, room.code);
  const winner = previous.places[0]!.placeId;
  for (const person of room.everyone) await vote(person, room.code, new Set([winner]));
  await sameResult(room, 'DIRECT_SCORE');
  await room.guests[0]!.page.getByRole('button', { name: 'Request Rematch' }).click();
  await room.host.page.getByRole('button', { name: 'Accept', exact: true }).click();
  await room.host.page.getByRole('dialog').getByRole('button', { name: 'Start New Round' }).click();
  const newIds = new Set<string>();
  for (const person of room.everyone) {
    await expect(person.page).toHaveURL(new RegExp(`/room/${room.code}/criteria$`));
    const state = contextStateSchema.parse(await read(person, room.code, 'context/state'));
    expect(state.round!.previousRoundId).toBe(previous.roundId);
    expect(state.round!.phase).toBe('COLLECTING');
    expect(state.myCriteria?.status).not.toBe('SUBMITTED');
    newIds.add(state.round!.roundId!);
    await room.submitCriteria(person, OPEN_CRITERIA);
  }
  expect(newIds.size).toBe(1);
  expect(newIds.has(previous.roundId)).toBe(false);
  await room.host.status.generateButton.click();
  await expect(room.host.page.getByTestId('swipe-deck')).toBeVisible();
  const next = await deck(room.host, room.code);
  expect(next.roundId).toBe([...newIds][0]);
  expect(
    next.places.some((place) => previous.places.some((old) => old.placeId === place.placeId)),
  ).toBe(false);
});
