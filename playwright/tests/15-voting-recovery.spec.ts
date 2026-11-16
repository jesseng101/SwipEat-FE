import { io } from 'socket.io-client';
import type { Page } from '@playwright/test';
import { PRESETS, API_URL } from '../support/env';
import { expect, test } from '../support/fixtures';
import { reachVoting, swipeAll } from '../support/voting';
import { OPEN_CRITERIA } from '../support/room';

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });

test('accepted criteria Submit leaves edit mode even when its follow-up read fails', async ({
  openRoom,
}) => {
  const room = await openRoom({
    host: 'CriteriaAck',
    guests: ['Bao', 'An'],
    preset: PRESETS.hcmut1,
  });
  await room.startRound();
  for (const guest of room.guests) await room.submitCriteria(guest, OPEN_CRITERIA);
  const page = room.host.page;
  await room.host.criteria.fill(OPEN_CRITERIA);
  let acknowledged = false;
  page.on('response', (response) => {
    if (
      response.request().method() === 'POST' &&
      response.url().endsWith('/context/criteria/me/submit') &&
      response.ok()
    )
      acknowledged = true;
  });
  await page.route('**/context/state', (route) =>
    acknowledged ? route.abort('failed') : route.continue(),
  );
  try {
    await room.host.criteria.submit();
    await expect(page).toHaveURL(new RegExp(`/room/${room.code}/status$`));
    await expect(page.getByRole('alert')).toContainText('Could not connect');
    await expect(room.host.status.generateButton).toBeDisabled();
    await page.unroute('**/context/state');
    await button(page, 'Try again').click();
    await expect(room.host.status.generateButton).toBeEnabled();
  } finally {
    await page.unroute('**/context/state');
  }
});
async function tabTo(page: Page, name: string) {
  for (let i = 0; i < 100; i++) {
    if (await button(page, name).evaluate((e) => e === document.activeElement)) return;
    await page.keyboard.press('Tab');
  }
  throw new Error(`Keyboard could not reach ${name}`);
}

test('375px keyboard flow, accessible confirmation and zero pre-confirm POSTs', async ({
  openRoom,
}, testInfo) => {
  const room = await openRoom({ host: 'Keyboard', guests: ['Bao', 'An'], preset: PRESETS.hcmut1 });
  await room.host.page.setViewportSize({ width: 375, height: 812 });
  await reachVoting(room);
  const page = room.host.page;
  await page.bringToFront();
  await page.evaluate(() => {
    const timing = window as Window & { __swipeatInputMs?: number[] };
    timing.__swipeatInputMs = [];
    document.addEventListener(
      'click',
      (event) => {
        if (
          !(event.target instanceof Element) ||
          !event.target.closest('[data-testid="swipe-pass"]')
        )
          return;
        const started = performance.now();
        requestAnimationFrame(() => timing.__swipeatInputMs!.push(performance.now() - started));
      },
      true,
    );
  });
  const posts: string[] = [];
  const publicFrames: string[] = [];
  page.on('request', (r) => {
    if (r.method() === 'POST' && r.url().endsWith('/voting/ballot')) posts.push(r.url());
  });
  const guestSession = await room.guests[0]!.session(room.code);
  const socket = io(API_URL, {
    auth: { token: guestSession.participantToken },
    transports: ['websocket'],
    autoConnect: false,
  });
  socket.on('vote:status-changed', (payload: unknown) =>
    publicFrames.push(JSON.stringify(payload)),
  );
  page.on('close', () => socket.disconnect());
  await new Promise<void>((resolve, reject) => {
    socket.once('connect', resolve);
    socket.once('connect_error', reject);
    socket.connect();
  });
  await tabTo(page, 'Pass');
  for (let i = 0; i < 20; i++) {
    await expect(page.getByTestId('swipe-pass')).toBeFocused();
    await page.keyboard.press('Enter');
    if (i < 19) await expect(page.getByTestId('swipe-deck')).toContainText(`Card ${i + 2} of 20`);
  }
  await expect(page.getByRole('heading', { name: 'Review your choices' })).toBeFocused();
  await expect
    .poll(() =>
      page.evaluate(
        () => (window as Window & { __swipeatInputMs?: number[] }).__swipeatInputMs?.length ?? 0,
      ),
    )
    .toBe(20);
  const timings = await page.evaluate(
    () => (window as Window & { __swipeatInputMs?: number[] }).__swipeatInputMs ?? [],
  );
  await testInfo.attach('local-input-frame-ms', {
    body: JSON.stringify(timings),
    contentType: 'application/json',
  });
  expect(Math.max(...timings)).toBeLessThanOrEqual(200);
  await expect(button(page, 'Choose a Super Like')).toBeDisabled();
  await tabTo(page, 'Submit Vote');
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog', { name: 'Submit your final vote?' });
  await expect(dialog).toContainText('Liked: 0');
  await expect(dialog).toContainText('Passed: 20');
  await expect(button(page, 'Cancel')).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(button(page, 'Confirm Submit')).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(button(page, 'Cancel')).toBeFocused();
  await testInfo.attach('confirmation-accessibility', {
    body: await dialog.ariaSnapshot(),
    contentType: 'text/plain',
  });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.keyboard.press('Escape');
  await expect(button(page, 'Submit Vote')).toBeFocused();
  expect(posts).toHaveLength(0);
  await page.keyboard.press('Enter');
  await tabTo(page, 'Confirm Submit');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: 'Vote submitted', exact: true })).toBeVisible();
  expect(posts).toHaveLength(1);
  for (const person of room.everyone) {
    const { participantToken } = await person.session(room.code);
    const response = await person.context.request.get(
      `${API_URL}/api/v1/rooms/${room.code}/voting/status`,
      { headers: { Authorization: `Bearer ${participantToken}` } },
    );
    expect(response.status()).toBe(200);
    expect(JSON.stringify(await response.json())).not.toMatch(
      /"choices"|superLikePlaceId|swipeCount|currentCard/,
    );
  }
  expect(publicFrames.length).toBeGreaterThan(0);
  for (const frame of publicFrames)
    expect(frame).not.toMatch(/"choices"|superLikePlaceId|swipeCount|currentCard/);
});

test('10-second missing acknowledgment keeps the ballot locked; Retry checks Pending then resends', async ({
  openRoom,
}) => {
  const room = await openRoom({ host: 'Timeout', guests: ['Bao', 'An'], preset: PRESETS.hcmut1 });
  await reachVoting(room);
  await swipeAll(room.host);
  const page = room.host.page;
  const requests: Array<{ method: string; body: unknown }> = [];
  page.on('request', (r) => {
    if (/\/voting\/ballot(?:\/me)?$/.test(r.url()))
      requests.push({ method: r.method(), body: r.method() === 'POST' ? r.postDataJSON() : null });
  });
  // Transport fault only: the first POST never reaches the real backend. No fake response or ballot is supplied.
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(
    '**/voting/ballot',
    async (route) => {
      await gate;
      await route.abort('timedout').catch(() => undefined);
    },
    { times: 1 },
  );
  try {
    await button(page, 'Submit Vote').click();
    const started = Date.now();
    await button(page, 'Confirm Submit').click();
    await expect(button(page, 'Check Status')).toBeVisible({ timeout: 15_000 });
    expect(Date.now() - started).toBeGreaterThanOrEqual(9500);
    await expect(page.locator('[data-review-action]').first()).toBeDisabled();
    release();
    await page.reload();
    await expect(button(page, 'Check Status')).toBeVisible();
    await button(page, 'Check Status').click();
    await expect(button(page, 'Retry')).toBeEnabled();
    expect(requests.filter((r) => r.method === 'POST')).toHaveLength(1);
    await button(page, 'Retry').click();
    await expect(page.getByRole('heading', { name: 'Vote submitted', exact: true })).toBeVisible();
    const posts = requests.filter((r) => r.method === 'POST');
    expect(posts).toHaveLength(2);
    const normalized = (body: unknown) => {
      const value = { ...(body as Record<string, unknown>) };
      delete value.submissionIdentity;
      return value;
    };
    expect(normalized(posts[1]!.body)).toEqual(normalized(posts[0]!.body));
    expect(requests.at(-2)?.method).toBe('GET');
    expect(requests.at(-1)?.method).toBe('POST');
  } finally {
    release();
  }
});

test('real acceptance with a lost POST response recovers without a duplicate vote; conflict cannot replace it', async ({
  openRoom,
}) => {
  const room = await openRoom({
    host: 'Lost response',
    guests: ['Bao', 'An'],
    preset: PRESETS.hcmut1,
  });
  await reachVoting(room);
  await swipeAll(room.host);
  const page = room.host.page;
  let submittedBody: Record<string, unknown> | undefined;
  let markAccepted!: () => void;
  const persisted = new Promise<void>((resolve) => {
    markAccepted = resolve;
  });
  await page.route(
    '**/voting/ballot',
    async (route) => {
      submittedBody = route.request().postDataJSON() as Record<string, unknown>;
      const accepted = await route.fetch();
      expect(accepted.status()).toBe(201);
      markAccepted();
      await route.abort('failed').catch(() => undefined);
    },
    { times: 1 },
  );
  await button(page, 'Submit Vote').click();
  await button(page, 'Confirm Submit').click();
  await persisted;
  // Either the status socket or GET recovery can authoritatively prove acceptance.
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Vote submitted', exact: true })).toBeVisible();
  expect(submittedBody).toBeDefined();
  const { participantToken } = await room.host.session(room.code);
  const url = `${API_URL}/api/v1/rooms/${room.code}/voting/ballot`;
  const headers = { Authorization: `Bearer ${participantToken}` };
  const retry = await room.host.context.request.post(url, { headers, data: submittedBody });
  expect(retry.status()).toBe(200);
  const original = (await retry.json()) as { ballot: { ballotId: string }; outcome: string };
  expect(original.outcome).toBe('ALREADY_ACCEPTED');
  const conflict = await room.host.context.request.post(url, {
    headers,
    data: { ...submittedBody, superLikePlaceId: 'different-place' },
  });
  expect(conflict.status()).toBe(409);
  const error = (await conflict.json()) as {
    error: { code: string; acceptedBallot: { ballotId: string } };
  };
  expect(error.error.code).toBe('ALREADY_SUBMITTED_CONFLICT');
  expect(error.error.acceptedBallot.ballotId).toBe(original.ballot.ballotId);
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Vote submitted', exact: true })).toBeVisible();
});
