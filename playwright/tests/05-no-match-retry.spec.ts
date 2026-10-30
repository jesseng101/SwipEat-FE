import { PRESETS } from '../support/env';
import { expect, test } from '../support/fixtures';
import { OPEN_CRITERIA } from '../support/room';

/**
 * E2E-05 – AC-07.1, AC-07.2, AC-07.3, BR-33, BR-34
 * Test plan: TC_EP2_102, 103, 104, 105, 106
 * KTX Khu B has no place that accommodates shellfish allergies, so Thy's VEGAN + shellfish
 * constraint within 1 km leaves nothing.
 */
test('no match: nothing is relaxed, an unchanged retry is blocked, a change allows the retry', async ({
  openRoom,
}) => {
  const room = await openRoom({ host: 'Thy', guests: ['Bao', 'An'], preset: PRESETS.ktxB });
  const strict = {
    radius: '1 km',
    budget: 'No preference',
    cuisines: ['No preference'],
    dietary: ['Vegan'],
    allergies: ['Crustacean Shellfish'],
  };
  const relaxed = { ...OPEN_CRITERIA, radius: '1 km' };

  await room.startRound();
  await room.submitCriteria(room.host, strict);
  await room.submitCriteria(room.guests[0]!, relaxed);
  await room.submitCriteria(room.guests[1]!, relaxed);

  await test.step('generating ends in No Matching Places for everybody, no deck', async () => {
    await room.host.status.generateButton.click();
    for (const person of room.everyone) {
      await expect(person.status.noMatchTitle).toBeVisible();
      await expect(person.page.getByText('Mandatory constraints were not relaxed.')).toBeVisible();
      await expect(person.deck.root).toHaveCount(0);
    }
  });

  await test.step('nothing was changed automatically: everybody is still Submitted', async () => {
    for (const person of room.everyone)
      await room.host.status.expectStatus(person.nickname, 'Submitted');
  });

  await test.step('retrying with unchanged input is blocked', async () => {
    await expect(room.host.status.generateButton).toBeDisabled();
  });

  await test.step('Thy reviews and relaxes their own criteria, then the Host can retry', async () => {
    await room.host.status.reviewCriteriaLink.click();
    await room.host.page.waitForURL(new RegExp(`/room/${room.code}/criteria`));
    await room.host.criteria.choose('dietary', 'Vegan'); // untick
    await room.host.criteria.choose('allergies', 'Crustacean Shellfish'); // untick
    await room.host.criteria.submit();
    await room.host.page.waitForURL(new RegExp(`/room/${room.code}/status`));
    await expect(room.host.status.generateButton).toBeEnabled();
  });

  await test.step('the retry produces one deck shared by everybody', async () => {
    await room.host.status.generateButton.click();
    for (const person of room.everyone) {
      await person.page.waitForURL(new RegExp(`/room/${room.code}/deck`));
      await expect(person.deck.root).toBeVisible();
    }
    const hostDeck = await room.host.deck.placeIds();
    expect(hostDeck.length).toBeGreaterThanOrEqual(1);
    for (const guest of room.guests) expect(await guest.deck.placeIds()).toEqual(hostDeck);
  });
});
