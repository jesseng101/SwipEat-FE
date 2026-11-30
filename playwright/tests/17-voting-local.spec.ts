import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { existsSync, readFileSync } from 'node:fs';

import type { Browser } from '@playwright/test';

import { API_URL, PRESETS } from '../support/env';
import { expect, test } from '../support/fixtures';
import type { Participant, Room } from '../support/room';
import { reachVoting, submitVote, swipeAll } from '../support/voting';

/**
 * E3-T19/T20 (QA, Vy) – scenarios that need the database or controlled failures, so they run only
 * against a disposable LOCAL stack: backend on :4000 with GRACE_PERIOD_SECONDS=8, database
 * `swipeat_e2e` in the Docker container `swipeat-qa-pg` (migrated, `db:seed` + `db:seed:fixtures`).
 * They are skipped on any other API URL, so staging is never touched.
 */

const LOCAL = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(API_URL);
const CONTAINER = process.env.QA_PG_CONTAINER ?? 'swipeat-qa-pg';
const DB = process.env.QA_PG_DB ?? 'swipeat_e2e';

test.skip(!LOCAL, 'needs the local backend and its disposable database');

const sql = (query: string): string =>
  execFileSync(
    'docker',
    ['exec', CONTAINER, 'psql', '-U', 'swipeat', '-d', DB, '-t', '-A', '-c', query],
    {
      encoding: 'utf8',
    },
  ).trim();

const authed = async (who: Participant, room: Room, path: string, data?: unknown) => {
  const { participantToken } = await who.session(room.code);
  const headers = { Authorization: `Bearer ${participantToken}` };
  const url = `${API_URL}/api/v1/rooms/${room.code}/voting${path}`;
  return data === undefined
    ? who.context.request.get(url, { headers })
    : who.context.request.post(url, { headers, data });
};

/**
 * Fixture participants are removed by the backend grace period (8 s) once their page closes, so
 * every fixture scenario re-seeds the three locked-deck rooms first (new participant ids).
 */
function reseedFixtures(): void {
  execFileSync('npm', ['run', 'db:seed:fixtures'], {
    cwd: process.env.QA_BE_DIR ?? '../backend',
    env: {
      ...process.env,
      DATABASE_URL: `postgresql://swipeat:swipeat@localhost:5432/${DB}`,
    },
    shell: true,
    stdio: 'ignore',
  });
}

/** Opens a seeded fixture room as its first guest (session injected, like a returning member). */
async function openFixture(browser: Browser, code: string, who: 'host' | 'guest_1' = 'guest_1') {
  reseedFixtures();
  const nick = who === 'host' ? 'Host' : 'Guest1';
  const id = sql(
    `select p.participant_id from participants p join rooms r on r.room_id=p.room_id where r.room_code='${code}' and p.nickname='${nick}'`,
  );
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.addInitScript(
    ([key, value]) => localStorage.setItem(key!, value!),
    [
      `swipeat:session:${code}`,
      JSON.stringify({ participantId: id, participantToken: `tok_${code.toLowerCase()}_${who}` }),
    ],
  );
  await page.goto(`/room/${code}/vote`);
  return { context, page };
}

test('TC_EP3_08/10/16/18/21/25: place card, View Details, drag swipe, double click, N=12 to Review', async ({
  browser,
}) => {
  const { context, page } = await openFixture(browser, 'E3DC12');
  const deck = page.getByTestId('swipe-deck');
  await expect(deck).toContainText('Card 1 of 12', { timeout: 30_000 });
  for (const id of ['place-name', 'place-address', 'place-distance', 'place-menu-preview']) {
    await expect(page.getByTestId(id)).toBeVisible();
  }
  await expect(page.getByTestId('place-distance')).toContainText('Estimated distance');
  // View Details: opens and closes without touching the card
  await page.getByTestId('view-details-button').click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByTestId('view-details-button')).toBeFocused();
  await expect(deck).toContainText('Card 1 of 12');
  // Drag right = Like, drag left = Pass
  const surface = page.getByTestId('swipe-surface');
  const box = (await surface.boundingBox())!;
  const mid = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  await page.mouse.move(mid.x, mid.y);
  await page.mouse.down();
  await page.mouse.move(mid.x + 220, mid.y, { steps: 8 });
  await page.mouse.up();
  await expect(deck).toContainText('Card 2 of 12');
  await page.mouse.move(mid.x, mid.y);
  await page.mouse.down();
  await page.mouse.move(mid.x - 220, mid.y, { steps: 8 });
  await page.mouse.up();
  await expect(deck).toContainText('Card 3 of 12');
  await expect(deck).toContainText('Card 3 of 12');
  // Finish: Review with 12 items, no Undo after the last card
  for (let i = 0; i < 12; i++) {
    if (await page.getByTestId('ballot-review').isVisible()) break;
    await page.getByTestId('swipe-pass').click();
  }
  await expect(page.getByTestId('ballot-review')).toBeVisible();
  await expect(page.getByTestId('swipe-undo')).toHaveCount(0);
  expect(
    await page.locator('[data-place-id]:has(button[data-review-action="toggle"])').count(),
  ).toBe(12);
  await context.close();
});

// KNOWN DEFECT (reported as bug, see master test plan TC_EP3_18): the second click of a quick
// double click lands on the NEXT card and records it too, so one gesture consumes two cards.
// `test.fail` keeps the suite green while the bug is open and turns red once it is fixed.
test.fail(
  'TC_EP3_18: a quick double click on Like records one decision and advances one card',
  async ({ browser }) => {
    const { context, page } = await openFixture(browser, 'E3DC12');
    const deck = page.getByTestId('swipe-deck');
    await expect(deck).toContainText('Card 1 of 12', { timeout: 30_000 });
    const like = page.getByTestId('swipe-like');
    await like.click();
    await page.waitForTimeout(120);
    await like.click();
    await expect(deck).toContainText(/Card [23] of 12/);
    await page.waitForTimeout(500);
    await expect(deck).toContainText('Card 2 of 12', { timeout: 2000 });
    await context.close();
  },
);

test('TC_EP3_12: the next card image is requested before the card is shown (preload)', async ({
  openRoom,
}) => {
  const room = await openRoom({ host: 'Thy', guests: ['Bao', 'An'], preset: PRESETS.hcmut1 });
  const bao = room.guests[0]!;
  const images = new Set<string>();
  bao.page.on('request', (r) => {
    if (/\/places\//.test(r.url()) && /\.(jpe?g|png|webp)/.test(r.url())) images.add(r.url());
  });
  await reachVoting(room);
  await expect(bao.page.getByTestId('swipe-deck')).toContainText('Card 1 of 20');
  await bao.page.waitForTimeout(1500);
  const names = await bao.page.evaluate(() =>
    performance.getEntriesByType('resource').map((e) => e.name),
  );
  const distinct = new Set(names.filter((n) => /\/places\//.test(n)));
  expect(distinct.size, `requested: ${[...images].join(', ')}`).toBeGreaterThanOrEqual(2);
});

test('TC_EP3_20: one-card deck goes straight to Review after the only decision', async ({
  browser,
}) => {
  const { context, page } = await openFixture(browser, 'E3DEC1');
  await expect(page.getByTestId('swipe-deck')).toContainText('Card 1 of 1', { timeout: 30_000 });
  await page.getByTestId('swipe-like').click();
  await expect(page.getByTestId('ballot-review')).toBeVisible();
  await expect(page.getByTestId('swipe-undo')).toHaveCount(0);
  await context.close();
});

test('TC_EP3_09/11: missing price/rating, broken image placeholder and 3 s fallback', async ({
  browser,
}) => {
  reseedFixtures();
  sql(
    `update deck_places set rating=null, price_level=null where deck_id=(select d.deck_id from master_decks d join rounds r on r.round_id=d.round_id join rooms rm on rm.room_id=r.room_id where rm.room_code='E3DC12') and place_id=(select place_id from deck_places where deck_id=(select d.deck_id from master_decks d join rounds r on r.round_id=d.round_id join rooms rm on rm.room_id=r.room_id where rm.room_code='E3DC12') order by rank limit 1)`,
  );
  const context = await browser.newContext();
  const page = await context.newPage();
  const imageRequests: string[] = [];
  await page.route(/\/places\/.*\.(jpg|png|webp)/, async (route) => {
    imageRequests.push(route.request().url());
    await route.abort();
  });
  const id = sql(
    `select p.participant_id from participants p join rooms r on r.room_id=p.room_id where r.room_code='E3DC12' and p.nickname='Guest1'`,
  );
  await page.addInitScript(
    ([key, value]) => localStorage.setItem(key!, value!),
    [
      'swipeat:session:E3DC12',
      JSON.stringify({ participantId: id, participantToken: 'tok_e3dc12_guest_1' }),
    ],
  );
  await page.goto('/room/E3DC12/vote');
  await expect(page.getByTestId('swipe-deck')).toContainText('Card 1 of 12', { timeout: 30_000 });
  await expect(page.getByTestId('place-price')).toContainText('Not available');
  await expect(page.getByTestId('place-rating')).toContainText('Not available');
  await expect(page.getByTestId('place-image-placeholder')).toBeVisible();
  await expect(page.getByTestId('swipe-like')).toBeEnabled();
  await context.close();

  // slow image (> 3 s) falls back to the placeholder and the controls stay usable
  const slowContext = await browser.newContext();
  const slow = await slowContext.newPage();
  await slow.route(/\/places\/.*\.(jpg|png|webp)/, async (route) => {
    await new Promise((r) => setTimeout(r, 6000));
    await route.abort().catch(() => undefined);
  });
  await slow.addInitScript(
    ([key, value]) => localStorage.setItem(key!, value!),
    [
      'swipeat:session:E3DC12',
      JSON.stringify({ participantId: id, participantToken: 'tok_e3dc12_guest_1' }),
    ],
  );
  await slow.goto('/room/E3DC12/vote');
  await expect(slow.getByTestId('swipe-deck')).toContainText('Card 1 of 12', { timeout: 30_000 });
  await expect(slow.getByTestId('place-image-placeholder')).toBeVisible({ timeout: 5000 });
  await expect(slow.getByTestId('swipe-like')).toBeEnabled();
  await slowContext.close();
});

test('TC_EP3_05/06/66: round not ready, broken deck and excluded member', async ({ openRoom }) => {
  const room = await openRoom({ host: 'Thy', guests: ['Bao', 'An'], preset: PRESETS.hcmut1 });
  const bao = room.guests[0]!;
  await room.startRound();
  const notReady = await authed(bao, room, '');
  expect(notReady.status()).toBe(409);
  expect(await notReady.text()).toContain('ROUND_NOT_READY');
  for (const person of room.everyone)
    await room.submitCriteria(person, {
      radius: '3 km',
      budget: 'No preference',
      cuisines: ['No preference'],
    });
  await room.host.status.generateButton.click();
  for (const person of room.everyone)
    await person.page.waitForURL(new RegExp(`/room/${room.code}/vote`), { timeout: 60_000 });
  // excluded member: 403 and no deck data
  const an = room.guests[1]!;
  sql(
    `update round_participants set excluded=true where participant_id=(select participant_id from participants p join rooms r on r.room_id=p.room_id where r.room_code='${room.code}' and p.nickname='An')`,
  );
  const excluded = await authed(an, room, '');
  expect(excluded.status()).toBe(403);
  const excludedBody = await excluded.text();
  expect(excludedBody).toContain('NOT_ROUND_PARTICIPANT');
  expect(excludedBody).not.toMatch(/placeId|photoUrl/);
  // broken deck (no places): DECK_INVALID, upstream error view, no Swipe
  sql(
    `delete from deck_places where deck_id=(select d.deck_id from master_decks d join rounds r on r.round_id=d.round_id join rooms rm on rm.room_id=r.room_id where rm.room_code='${room.code}')`,
  );
  const invalid = await authed(bao, room, '');
  expect(invalid.status()).toBe(409);
  expect(await invalid.text()).toContain('DECK_INVALID');
  await bao.page.reload();
  await expect(bao.page.getByTestId('swipe-deck')).toHaveCount(0, { timeout: 20_000 });
  await bao.page.screenshot({ path: 'artifacts/qa-deck-invalid.png' });
});

test('TC_EP3_62/63/61: room expiry mid-vote ends every screen, clears drafts, rejects submit', async ({
  openRoom,
}) => {
  test.setTimeout(240_000);
  const room = await openRoom({ host: 'Thy', guests: ['Bao', 'An'], preset: PRESETS.hcmut1 });
  await reachVoting(room);
  const bao = room.guests[0]!;
  const posts: string[] = [];
  for (const p of room.everyone)
    p.page.on('request', (r) => {
      if (r.method() === 'POST' && /\/voting\/ballot/.test(r.url())) posts.push(r.url());
    });
  const entry = await (await authed(bao, room, '')).json();
  for (let i = 0; i < 3; i++) await bao.page.getByTestId('swipe-like').click();
  sql(`update rooms set expires_at = now() - interval '1 minute' where room_code='${room.code}'`);
  for (const p of room.everyone)
    await expect(p.page.getByTestId('swipe-deck')).toHaveCount(0, { timeout: 100_000 });
  const keys = await bao.page.evaluate(() =>
    Object.keys(localStorage).filter((k) => k.startsWith('swipeat:vote-')),
  );
  expect(keys).toEqual([]);
  expect(posts).toHaveLength(0);
  const late = await authed(bao, room, '/ballot', {
    roundId: entry.roundId,
    deckId: entry.deckId,
    deckVersion: entry.deckVersion,
    choices: entry.places.map((p: { placeId: string }) => ({
      placeId: p.placeId,
      decision: 'PASS',
    })),
    superLikePlaceId: null,
  });
  expect(late.status()).toBe(410);
  expect(await late.text()).toContain('ROOM_EXPIRED');
  const ballotRows = sql(
    `select count(*) from ballots b join rounds r on r.round_id=b.round_id join rooms rm on rm.room_id=r.room_id where rm.room_code='${room.code}'`,
  );
  expect(ballotRows).toBe('0');
  await bao.page.screenshot({ path: 'artifacts/qa-room-expired.png' });
});

test('TC_EP3_07/60/65/59/70: timeout removal, Host transfer, departed voter ballot kept, reconnect reconcile', async ({
  openRoom,
}) => {
  test.setTimeout(240_000);
  const room = await openRoom({
    host: 'Thy',
    guests: ['Bao', 'An', 'Minh'],
    preset: PRESETS.hcmut1,
  });
  await room.startRound();
  for (const person of room.everyone)
    await room.submitCriteria(person, {
      radius: '3 km',
      budget: 'No preference',
      cuisines: ['No preference'],
    });
  await expect(room.host.page.getByText('4 of 4 participants submitted')).toBeVisible();
  await room.host.page.waitForTimeout(1500);
  await room.host.status.generateButton.click();
  for (const person of room.everyone)
    await person.page.waitForURL(new RegExp(`/room/${room.code}/vote`), { timeout: 60_000 });
  const [host, bao, an, minh] = [room.host, room.guests[0]!, room.guests[1]!, room.guests[2]!];
  // Bao submits, then An goes offline; An reconnects and sees Bao as Submitted (TC_59)
  await an.context.setOffline(true);
  await swipeAll(bao);
  await submitVote(bao);
  await an.context.setOffline(false);
  await expect(
    an.page
      .locator('[data-testid="vote-status-roster"] [data-testid^="status-"]', {
        hasText: 'Submitted',
      })
      .first(),
  ).toBeVisible({ timeout: 30_000 });
  // Bao (already submitted) leaves: ballot row stays with participant_id NULL (TC_65)
  await bao.leaveRoom(room.code);
  await expect
    .poll(() =>
      sql(
        `select count(*) from ballots b join rounds r on r.round_id=b.round_id join rooms rm on rm.room_id=r.room_id where rm.room_code='${room.code}' and b.participant_id is null`,
      ),
    )
    .toBe('1');
  const choices = sql(
    `select count(*) from ballot_choices c join ballots b on b.ballot_id=c.ballot_id join rounds r on r.round_id=b.round_id join rooms rm on rm.room_id=r.room_id where rm.room_code='${room.code}'`,
  );
  expect(choices).toBe('20');
  // Host loses the connection beyond the grace period: Host role moves, An and Minh keep voting (TC_60)
  for (let i = 0; i < 4; i++) await an.page.getByTestId('swipe-like').click();
  await host.context.setOffline(true);
  await expect
    .poll(
      () =>
        sql(
          `select p.nickname from participants p join rooms r on r.room_id=p.room_id where r.room_code='${room.code}' and p.role='HOST'`,
        ),
      { timeout: 60_000 },
    )
    .not.toBe('Thy');
  await expect(an.page.getByTestId('swipe-deck')).toContainText('Card 5 of 20');
  // Minh times out (grace 8 s): removed from the round; his tab can no longer vote (TC_07)
  await minh.context.setOffline(true);
  await expect
    .poll(
      () =>
        sql(
          `select count(*) from participants p join rooms r on r.room_id=p.room_id where r.room_code='${room.code}' and p.nickname='Minh'`,
        ),
      { timeout: 60_000 },
    )
    .toBe('0');
  await minh.context.setOffline(false);
  await minh.page.reload().catch(() => undefined);
  await expect(minh.page.getByTestId('swipe-deck')).toHaveCount(0, { timeout: 30_000 });
  await minh.page.screenshot({ path: 'artifacts/qa-eligibility-lost.png' });
  // TC_70: the backend log never contains choices or the Super Like.
  // The log path is explicit (E2E_BE_LOG_PATH). A missing or empty log is reported as skipped,
  // never as a privacy pass, because an empty string would satisfy the negative assertion.
  const logPath =
    process.env.E2E_BE_LOG_PATH ?? `${process.env.TEMP ?? process.env.TMPDIR ?? ''}/be-local.log`;
  const log = existsSync(logPath) ? readFileSync(logPath, 'utf8') : '';
  test.info().annotations.push({
    type: 'TC_70',
    description: log
      ? `backend log inspected: ${logPath}`
      : `SKIPPED: backend log not captured at ${logPath}; set E2E_BE_LOG_PATH`,
  });
  if (log) expect(log).not.toMatch(/superLikePlaceId|"decision"/);
});

test('TC_EP3_29/30: mismatching or foreign local drafts are deleted, never reused', async ({
  openRoom,
}) => {
  const room = await openRoom({ host: 'Thy', guests: ['Bao', 'An'], preset: PRESETS.hcmut1 });
  await reachVoting(room);
  const bao = room.guests[0]!;
  const { participantId } = await bao.session(room.code);
  for (let i = 0; i < 3; i++) await bao.page.getByTestId('swipe-like').click();
  // a draft of another participant/round in the same browser profile (shared device)
  await bao.page.evaluate((pid) => {
    localStorage.setItem(
      'swipeat:vote-draft:11111111-1111-4111-8111-111111111111:22222222-2222-4222-8222-222222222222',
      JSON.stringify({ schemaVersion: 1, participantId: '11111111-1111-4111-8111-111111111111' }),
    );
    const key = Object.keys(localStorage).find(
      (k) => k.startsWith('swipeat:vote-draft:') && k.includes(pid),
    )!;
    const draft = JSON.parse(localStorage.getItem(key)!);
    draft.deckVersion = 99; // stale deck version
    localStorage.setItem(key, JSON.stringify(draft));
  }, participantId);
  await bao.page.reload();
  await expect(bao.page.getByTestId('swipe-deck')).toContainText('Card 1 of 20', {
    timeout: 30_000,
  });
  const keys = await bao.page.evaluate(() =>
    Object.keys(localStorage).filter((k) => k.startsWith('swipeat:vote-draft:')),
  );
  expect(keys.some((k) => k.includes('11111111-1111-4111-8111'))).toBe(false);
});

test('TC_EP3_13/38: 375 px layout of Swipe and Review, state not by colour only', async ({
  openRoom,
}) => {
  const room = await openRoom({ host: 'Thy', guests: ['Bao', 'An'], preset: PRESETS.hcmut1 });
  await reachVoting(room);
  const bao = room.guests[0]!;
  await bao.page.setViewportSize({ width: 375, height: 812 });
  const noOverflow = () =>
    bao.page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
  expect(await noOverflow()).toBe(true);
  await swipeAll(bao);
  expect(await noOverflow()).toBe(true);
  const buttons = bao.page.locator('button[data-review-action]');
  const first = buttons.first();
  await expect(first).toHaveAttribute('aria-pressed', /true|false/);
  await expect(bao.page.getByText('Liked').first()).toBeVisible();
});

test('TC_EP3_28: refresh in Review keeps toggles and the Super Like', async ({ openRoom }) => {
  const room = await openRoom({ host: 'Thy', guests: ['Bao', 'An'], preset: PRESETS.hcmut1 });
  await reachVoting(room);
  const bao = room.guests[0]!;
  await swipeAll(bao);
  const firstSuper = bao.page.locator('button[data-review-action="super"]').first();
  await firstSuper.click();
  const name = await bao.page.getByText(/^Super Like: /).innerText();
  await bao.page.reload();
  await expect(bao.page.getByTestId('ballot-review')).toBeVisible({ timeout: 30_000 });
  await expect(bao.page.getByText(name)).toBeVisible();
  await expect(bao.page.getByRole('heading', { name: /Liked \(10\)/ })).toBeVisible();
});
