import { API_URL, PRESETS } from '../support/env';
import { expect, test } from '../support/fixtures';
import type { Participant, Room } from '../support/room';
import { reachVoting, submitVote, swipeAll, swipeClick } from '../support/voting';

/**
 * E3-T20 (QA, Vy) – extra Epic 3 scenarios beyond specs 14/15, mapped to the test cases in the
 * "Epic 3 - Voting" tab of the master test plan (TC_EP3_xx). Needs a build with
 * VITE_ENABLE_EPIC3_VOTING=true (project `epic3`).
 */

const api = async (person: Participant, room: Room, path: string, init?: { data?: unknown }) => {
  const { participantToken } = await person.session(room.code);
  const headers = { Authorization: `Bearer ${participantToken}` };
  const url = `${API_URL}/api/v1/rooms/${room.code}/voting${path}`;
  return init
    ? person.context.request.post(url, { headers, data: init.data })
    : person.context.request.get(url, { headers });
};

test('TC_EP3_14/15/32/44: no vote request before Confirm; Cancel and Esc send nothing', async ({
  openRoom,
}) => {
  const room = await openRoom({ host: 'Thy', guests: ['Bao', 'An'], preset: PRESETS.hcmut1 });
  await reachVoting(room);
  const bao = room.guests[0]!;
  const voteRequests: string[] = [];
  bao.page.on('request', (r) => {
    if (/\/voting\/ballot/.test(r.url()) && r.method() === 'POST') voteRequests.push(r.url());
  });
  await swipeAll(bao);
  await bao.page.getByRole('button', { name: 'Submit Vote' }).click();
  const dialog = bao.page.getByRole('dialog', { name: 'Submit your final vote?' });
  await expect(dialog).toBeVisible();
  await bao.page.getByRole('button', { name: 'Cancel' }).click();
  await expect(bao.page.getByTestId('ballot-review')).toBeVisible();
  await bao.page.getByRole('button', { name: 'Submit Vote' }).click();
  await bao.page.keyboard.press('Escape');
  await expect(bao.page.getByTestId('ballot-review')).toBeVisible();
  expect(voteRequests).toHaveLength(0);
});

test('TC_EP3_23/24/26: Undo goes back one card, is disabled on card 1 and survives refresh', async ({
  openRoom,
}) => {
  const room = await openRoom({ host: 'Thy', guests: ['Bao', 'An'], preset: PRESETS.hcmut1 });
  await reachVoting(room);
  const { page } = room.guests[0]!;
  const deck = page.getByTestId('swipe-deck');
  await expect(page.getByTestId('swipe-undo')).toBeDisabled();
  await swipeClick(page.getByTestId('swipe-like'));
  await swipeClick(page.getByTestId('swipe-pass'));
  await expect(deck).toContainText('Card 3 of 20');
  await swipeClick(page.getByTestId('swipe-undo'));
  await expect(deck).toContainText('Card 2 of 20');
  await expect(page.getByTestId('swipe-undo')).toBeDisabled();
  await page.reload();
  await expect(deck).toContainText('Card 2 of 20', { timeout: 20_000 });
  await expect(page.getByTestId('swipe-undo')).toBeDisabled();
});

test('TC_EP3_36–42/53: Review toggles, single Super Like transfer and all-Pass submit', async ({
  openRoom,
}) => {
  const room = await openRoom({ host: 'Thy', guests: ['Bao', 'An'], preset: PRESETS.hcmut1 });
  await reachVoting(room);
  const { page } = room.guests[0]!;
  await swipeAll(room.guests[0]!);
  const superButtons = page.locator('button[data-review-action="super"]');
  await expect(page.getByRole('heading', { name: /Liked \(10\)/ })).toBeVisible();
  await expect(page.getByRole('heading', { name: /Passed \(10\)/ })).toBeVisible();
  // Super Like: one at a time, transferable.
  await superButtons.nth(0).click();
  await expect(superButtons.nth(0)).toHaveAttribute('aria-pressed', 'true');
  await superButtons.nth(1).click();
  await expect(superButtons.nth(1)).toHaveAttribute('aria-pressed', 'true');
  await expect(superButtons.nth(0)).toHaveAttribute('aria-pressed', 'false');
  await expect(page.locator('button[data-review-action="super"][aria-pressed="true"]')).toHaveCount(
    1,
  );
  // Toggling the Super-Liked place to Pass clears the Super Like.
  await page
    .locator('[data-place-id] button[data-review-action="toggle"][aria-pressed="true"]')
    .nth(1)
    .click();
  await expect(page.getByText('Super Like: None')).toBeVisible();
  await expect(page.getByRole('heading', { name: /Liked \(9\)/ })).toBeVisible();
  // Toggle every Liked place to Pass: all-Pass, Super Like disabled, Submit still enabled.
  while ((await page.locator('button[data-review-action="super"]').count()) > 0)
    await page.locator('button[data-review-action="toggle"][aria-pressed="true"]').first().click();
  await expect(page.getByRole('heading', { name: /Passed \(20\)/ })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Choose a Super Like' })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Submit Vote' })).toBeEnabled();
  await submitVote(room.guests[0]!);
});

test('TC_EP3_02/03/66: a late joiner stays in the Lobby and the voting API rejects them', async ({
  openRoom,
}) => {
  const room = await openRoom({ host: 'Thy', guests: ['Bao', 'An'], preset: PRESETS.hcmut1 });
  await reachVoting(room);
  const hoa = await room.join('Hoa');
  await expect(hoa.page).not.toHaveURL(/\/vote/);
  await expect(hoa.page.getByTestId('swipe-deck')).toHaveCount(0);
  for (const path of ['', '/status', '/ballot/me']) {
    const response = await api(hoa, room, path);
    expect(response.status(), path).toBe(403);
    const body = await response.text();
    expect(body).toContain('NOT_ROUND_PARTICIPANT');
    expect(body).not.toMatch(/placeId|photoUrl/);
  }
  const post = await api(hoa, room, '/ballot', { data: {} });
  expect(post.status()).toBe(403);
});

test('TC_EP3_31: blocked storage shows the warning and the vote still works in memory', async ({
  openRoom,
}) => {
  const room = await openRoom({ host: 'Thy', guests: ['Bao', 'An'], preset: PRESETS.hcmut1 });
  await reachVoting(room);
  const { page } = room.guests[0]!;
  // Only the vote draft keys fail, so the EPIC 1 session keeps working.
  await page.addInitScript(() => {
    const original = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key: string, value: string) {
      if (key.startsWith('swipeat:vote-')) throw new DOMException('blocked', 'QuotaExceededError');
      return original.call(this, key, value);
    };
  });
  await page.reload();
  await expect(page.getByTestId('swipe-deck')).toBeVisible({ timeout: 20_000 });
  await swipeClick(page.getByTestId('swipe-like'));
  await expect(
    page.getByRole('alert').filter({ hasText: 'could not save your choices' }),
  ).toBeVisible();
  await expect(page.getByTestId('swipe-deck')).toContainText('Card 2 of 20');
});

test('TC_EP3_50/51/67/48/49: ballot API validation, mismatch, auth, idempotency and conflict', async ({
  openRoom,
}) => {
  const room = await openRoom({ host: 'Thy', guests: ['Bao', 'An'], preset: PRESETS.hcmut1 });
  await reachVoting(room);
  const bao = room.guests[0]!;
  const entry = await (await api(bao, room, '')).json();
  const choices = entry.places.map((p: { placeId: string }, i: number) => ({
    placeId: p.placeId,
    decision: i % 2 === 0 ? 'LIKE' : 'PASS',
  }));
  const base = { roundId: entry.roundId, deckId: entry.deckId, deckVersion: entry.deckVersion };
  const post = (data: unknown) => api(bao, room, '/ballot', { data });
  const rule = async (response: Awaited<ReturnType<typeof post>>) =>
    ((await response.json()).error.details ?? []).map((d: { rule: string }) => d.rule);

  // 401 without a valid token
  const noToken = await bao.context.request.get(`${API_URL}/api/v1/rooms/${room.code}/voting`, {
    headers: { Authorization: 'Bearer nope' },
  });
  expect(noToken.status()).toBe(401);
  // 422 variants – nothing is stored
  const incomplete = await post({ ...base, choices: choices.slice(1), superLikePlaceId: null });
  expect(incomplete.status()).toBe(422);
  expect(await rule(incomplete)).toContain('INCOMPLETE');
  const duplicate = await post({
    ...base,
    choices: [...choices.slice(0, -1), choices[0]],
    superLikePlaceId: null,
  });
  expect(duplicate.status()).toBe(422);
  expect(await rule(duplicate)).toContain('DUPLICATE_PLACE');
  const extra = await post({
    ...base,
    choices: [...choices.slice(0, -1), { placeId: 'not-in-deck', decision: 'LIKE' }],
    superLikePlaceId: null,
  });
  expect(extra.status()).toBe(422);
  expect(await rule(extra)).toContain('EXTRA_PLACE');
  const badSuper = await post({ ...base, choices, superLikePlaceId: choices[1].placeId });
  expect(badSuper.status()).toBe(422);
  expect(await rule(badSuper)).toContain('INVALID_SUPER_LIKE');
  // 409 DECK_MISMATCH
  const mismatch = await post({ ...base, deckVersion: 99, choices, superLikePlaceId: null });
  expect(mismatch.status()).toBe(409);
  expect((await mismatch.json()).error.code).toBe('DECK_MISMATCH');
  // still PENDING
  expect((await (await api(bao, room, '/ballot/me')).json()).myStatus).toBe('PENDING');
  // 201, then 200 for the same ballot in another order, then 409 for a different one
  const first = await post({ ...base, choices, superLikePlaceId: choices[0].placeId });
  expect(first.status()).toBe(201);
  const firstBody = await first.json();
  const again = await post({
    ...base,
    choices: [...choices].reverse(),
    superLikePlaceId: choices[0].placeId,
    submissionIdentity: 'another-token',
  });
  expect(again.status()).toBe(200);
  const againBody = await again.json();
  expect(againBody.outcome).toBe('ALREADY_ACCEPTED');
  expect(againBody.ballot.ballotId).toBe(firstBody.ballot.ballotId);
  const different = await post({ ...base, choices, superLikePlaceId: null });
  expect(different.status()).toBe(409);
  expect((await different.json()).error.code).toBe('ALREADY_SUBMITTED_CONFLICT');
  const me = await (await api(bao, room, '/ballot/me')).json();
  expect(me.myStatus).toBe('SUBMITTED');
  expect(me.ballot.superLikePlaceId).toBe(choices[0].placeId);
});

test('TC_EP3_52: ten parallel submissions store exactly one ballot', async ({ openRoom }) => {
  const room = await openRoom({ host: 'Thy', guests: ['Bao', 'An'], preset: PRESETS.hcmut1 });
  await reachVoting(room);
  const bao = room.guests[0]!;
  const entry = await (await api(bao, room, '')).json();
  const make = (superLike: string | null) => ({
    roundId: entry.roundId,
    deckId: entry.deckId,
    deckVersion: entry.deckVersion,
    choices: entry.places.map((p: { placeId: string }, i: number) => ({
      placeId: p.placeId,
      decision: i % 2 === 0 ? 'LIKE' : 'PASS',
    })),
    superLikePlaceId: superLike,
  });
  const first = entry.places[0].placeId as string;
  const responses = await Promise.all(
    Array.from({ length: 10 }, (_, i) =>
      api(bao, room, '/ballot', { data: make(i % 2 === 0 ? first : null) }),
    ),
  );
  const statuses = responses.map((r) => r.status());
  expect(statuses.filter((s) => s === 201)).toHaveLength(1);
  for (const s of statuses) expect([200, 201, 409]).toContain(s);
  const me = await (await api(bao, room, '/ballot/me')).json();
  expect(me.myStatus).toBe('SUBMITTED');
});
