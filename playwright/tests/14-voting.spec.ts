import { PRESETS } from '../support/env';
import { expect, test } from '../support/fixtures';
import { OPEN_CRITERIA, type Participant, type Room } from '../support/room';

/**
 * E3-T17 – the Epic 3 voting flow against the real backend (several browser contexts).
 * Needs the frontend built with VITE_ENABLE_EPIC3_VOTING=true (the deck screen then hands over
 * to /room/:code/vote). See playwright/README.md, "EPIC 3".
 */

async function reachVoting(room: Room): Promise<void> {
  await room.startRound();
  for (const person of room.everyone) await room.submitCriteria(person, OPEN_CRITERIA);
  await room.host.status.generateButton.click();
  for (const person of room.everyone) {
    await person.page.waitForURL(new RegExp(`/room/${room.code}/vote`), { timeout: 60_000 });
    await expect(person.page.getByTestId('swipe-deck')).toBeVisible();
  }
}

/** Swipes every card with the buttons: Like on even positions, Pass on odd ones. */
async function swipeAll(person: Participant, total = 20): Promise<void> {
  for (let i = 0; i < total; i++) {
    const button = person.page.getByTestId(i % 2 === 0 ? 'swipe-like' : 'swipe-pass');
    await expect(button).toBeEnabled();
    await button.click();
  }
  await expect(person.page.getByTestId('ballot-review')).toBeVisible();
}

async function submitVote(person: Participant): Promise<void> {
  await person.page.getByRole('button', { name: 'Submit Vote' }).click();
  await person.page.getByRole('button', { name: 'Confirm Submit' }).click();
  await expect(person.page.getByRole('heading', { name: 'Vote submitted' })).toBeVisible({
    timeout: 30_000,
  });
}

const submittedCount = (person: Participant) =>
  person.page.locator('[data-testid="vote-status-roster"] [data-testid^="status-"]', {
    hasText: 'Submitted',
  });

test('three members swipe, review, confirm and submit; others only see Submitted', async ({
  openRoom,
}) => {
  const room = await openRoom({ host: 'Thy', guests: ['Bao', 'An'], preset: PRESETS.hcmut1 });
  await reachVoting(room);
  const [host, bao, an] = [room.host, room.guests[0]!, room.guests[1]!];

  await test.step('Bao votes with a Super Like; Host and An see Bao as Submitted, nothing more', async () => {
    await swipeAll(bao);
    const firstLike = bao.page
      .locator('button[data-review-action][aria-label^="Super Like"]')
      .first();
    await firstLike.click();
    await submitVote(bao);
    await expect(submittedCount(host).first()).toBeVisible({ timeout: 20_000 });
    await expect(submittedCount(an).first()).toBeVisible({ timeout: 20_000 });
    // Private: no choice or decision text in the other members' pages.
    for (const other of [host, an]) {
      const text = await other.page.locator('body').innerText();
      expect(text).not.toMatch(/Super Like|Liked|Passed/);
    }
  });

  await test.step('a refresh keeps Bao on the Submitted screen (marker + server status)', async () => {
    await bao.page.reload();
    await expect(bao.page.getByRole('heading', { name: 'Vote submitted' })).toBeVisible({
      timeout: 20_000,
    });
  });

  await test.step('An refreshes mid-swipe and resumes from the local draft', async () => {
    for (let i = 0; i < 5; i++) await an.page.getByTestId('swipe-like').click();
    await an.page.reload();
    await expect(an.page.getByTestId('swipe-deck')).toContainText('Card 6 of 20', {
      timeout: 20_000,
    });
  });

  await test.step('An and the Host finish; everyone ends on Submitted', async () => {
    for (let i = 5; i < 20; i++) await an.page.getByTestId('swipe-pass').click();
    await expect(an.page.getByTestId('ballot-review')).toBeVisible();
    await submitVote(an);
    await swipeAll(host);
    await submitVote(host);
    for (const person of room.everyone) {
      await expect(person.page.getByRole('heading', { name: 'Vote submitted' })).toBeVisible();
    }
  });
});

test('a second tab of the same member is read-only until Take Over', async ({ openRoom }) => {
  const room = await openRoom({ host: 'Thy', guests: ['Bao', 'An'], preset: PRESETS.hcmut1 });
  await reachVoting(room);
  const bao = room.guests[0]!;
  const second = await bao.newTab();
  await second.goto(`/room/${room.code}/vote`);
  await expect(second.getByTestId('vote-lease-notice')).toBeVisible({ timeout: 20_000 });
  await second.getByRole('button', { name: /take over/i }).click();
  await expect(second.getByTestId('swipe-like')).toBeEnabled({ timeout: 20_000 });
  await expect(bao.page.getByTestId('vote-lease-notice')).toBeVisible({ timeout: 20_000 });
});

test('a member who leaves mid-vote ends their session; the others keep voting', async ({
  openRoom,
}) => {
  const room = await openRoom({ host: 'Thy', guests: ['Bao', 'An'], preset: PRESETS.hcmut1 });
  await reachVoting(room);
  const [host, bao, an] = [room.host, room.guests[0]!, room.guests[1]!];
  await bao.leaveRoom(room.code);
  // session:ended (not voting:terminated) reaches the leaver's tab (contract 5.2, v0.2.4).
  await expect(bao.page.getByTestId('swipe-deck')).toHaveCount(0, { timeout: 20_000 });
  await expect(an.page.getByTestId('swipe-deck')).toBeVisible();
  await swipeAll(host);
  await submitVote(host);
  await expect(submittedCount(an).first()).toBeVisible({ timeout: 20_000 });
});
