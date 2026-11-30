import { expect } from '@playwright/test';
import { OPEN_CRITERIA, type Participant, type Room } from './room';

export async function reachVoting(room: Room): Promise<void> {
  await room.startRound();
  for (const person of room.everyone) await room.submitCriteria(person, OPEN_CRITERIA);
  await room.host.status.generateButton.click();
  for (const person of room.everyone) {
    await person.page.waitForURL(new RegExp(`/room/${room.code}/vote`), { timeout: 60_000 });
    await expect(person.page.getByTestId('swipe-deck')).toBeVisible();
  }
}

/** Swipes every card with the buttons: Like on even positions, Pass on odd ones. */
export async function swipeAll(person: Participant, total = 20): Promise<void> {
  for (let i = 0; i < total; i++) {
    const button = person.page.getByTestId(i % 2 === 0 ? 'swipe-like' : 'swipe-pass');
    await expect(button).toBeEnabled();
    await button.click();
  }
  await expect(person.page.getByTestId('ballot-review')).toBeVisible();
}

export async function submitVote(person: Participant): Promise<void> {
  await person.page.getByRole('button', { name: 'Submit Vote' }).click();
  await person.page.getByRole('button', { name: 'Confirm Submit' }).click();
  await expect(
    person.page
      .getByRole('heading', { name: 'Vote submitted' })
      .or(person.page.locator('#result-title')),
  ).toBeVisible({ timeout: 30_000 });
}

export const submittedCount = (person: Participant) =>
  person.page.locator('[data-testid="vote-status-roster"] [data-testid^="status-"]', {
    hasText: 'Submitted',
  });
