import { PRESETS } from '../support/env';
import { expect, test } from '../support/fixtures';
import { OPEN_CRITERIA } from '../support/room';

/**
 * E2E-12 – Generate pressed in two Host tabs at the same time.
 * Test plan: TC_EP2_90, 91, 145 (UI part; the API part is in the Postman collection)
 * The duplicate request answers 409 GENERATION_IN_PROGRESS, which must look like "generating",
 * not like an error, and the whole group ends on the same single deck.
 */
test('two Generate clicks at once end in one deck and no error message', async ({ openRoom }) => {
  const room = await openRoom({ host: 'Thy', guests: ['Bao', 'An'], preset: PRESETS.hcmut1 });
  await room.startRound();
  for (const person of room.everyone) await room.submitCriteria(person, OPEN_CRITERIA);

  const second = await room.host.newTab();
  await second.goto(`/room/${room.code}/status`);
  const firstButton = room.host.status.generateButton;
  const secondButton = second.getByTestId('group-generate');
  await expect(secondButton).toBeEnabled();

  await Promise.all([firstButton.click(), secondButton.click().catch(() => undefined)]);

  for (const page of [room.host.page, second]) {
    await page.waitForURL(new RegExp(`/room/${room.code}/deck`));
    await expect(page.getByRole('alert')).toHaveCount(0);
  }
  const hostDeck = await room.host.deck.placeIds();
  expect(hostDeck).toHaveLength(20);
  for (const guest of room.guests) expect(await guest.deck.placeIds()).toEqual(hostDeck);
});
