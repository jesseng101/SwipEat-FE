import { PRESETS } from '../support/env';
import { expect, test } from '../support/fixtures';
import { OPEN_CRITERIA } from '../support/room';

/**
 * E2E-01 – AC-01.1, AC-02.1, AC-04.2, AC-06.6, AC-10.1, AC-10.3, AC-02.6
 * Test plan: TC_EP2_01, 18, 57, 77, 85, 86, 88, 41
 */
test('Host and two Guests start, submit, generate and get the same Master Deck', async ({
  openRoom,
}) => {
  const room = await openRoom({ host: 'Thy', guests: ['Bao', 'An'], preset: PRESETS.hcmut1 });

  await test.step('the Host starts and every participant lands on the criteria form', async () => {
    await expect(room.host.lobby.startButton).toBeEnabled();
    await room.startRound();
  });

  await test.step('everybody submits valid criteria; the Host sees all Submitted', async () => {
    for (const person of room.everyone) await room.submitCriteria(person, OPEN_CRITERIA);
    for (const person of room.everyone) {
      await room.host.status.expectStatus(person.nickname, 'Submitted');
    }
    await expect(room.host.status.generateButton).toBeEnabled();
    await expect(room.host.status.generateButton).toHaveText('Generate Master Deck');
  });

  await test.step('the Host generates; everybody moves to the deck automatically', async () => {
    await room.host.status.generateButton.click();
    for (const person of room.everyone) {
      await person.page.waitForURL(new RegExp(`/room/${room.code}/deck`));
      await expect(person.deck.root).toBeVisible();
    }
  });

  const hostDeck = await room.host.deck.placeIds();

  await test.step('more than 20 places are eligible: exactly 20, no duplicates', async () => {
    expect(hostDeck).toHaveLength(20);
    expect(new Set(hostDeck).size).toBe(20);
    expect(await room.host.deck.size()).toBe(20);
  });

  await test.step('every participant receives the same ids in the same order', async () => {
    for (const guest of room.guests) expect(await guest.deck.placeIds()).toEqual(hostDeck);
  });

  await test.step('seed data carries the demo-data notice', async () => {
    await expect(room.host.deck.demoNotice).toContainText('fictional');
  });

  await test.step('the criteria form is locked once the deck exists', async () => {
    const guest = room.guests[0]!;
    await guest.page.goto(`/room/${room.code}/criteria`);
    // Either the router sends the participant back to the deck or the form shows the locked state.
    await expect(
      guest.deck.root.or(
        guest.page.getByText('Criteria are locked because generation has started.'),
      ),
    ).toBeVisible();
    await expect(guest.criteria.submitButton).toHaveCount(0);
  });
});
