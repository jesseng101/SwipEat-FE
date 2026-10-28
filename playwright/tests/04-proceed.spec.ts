import { PRESETS } from '../support/env';
import { expect, test } from '../support/fixtures';
import { OPEN_CRITERIA, type Room } from '../support/room';

/** Four people; three submit and the fourth (Minh) stays pending. */
async function threeOfFourSubmitted(room: Room) {
  const minh = room.guests[2]!;
  await room.startRound();
  for (const person of [room.host, room.guests[0]!, room.guests[1]!]) {
    await room.submitCriteria(person, OPEN_CRITERIA);
  }
  return minh;
}

/**
 * E2E-04 – AC-04.2, AC-04.3, AC-10.2, BR-07, BR-08, VE-11
 * Test plan: TC_EP2_58, 94, 95
 */
test('Proceed with three of four submitted: the pending member is excluded and gets no deck', async ({
  openRoom,
}) => {
  const room = await openRoom({
    host: 'Thy',
    guests: ['Bao', 'An', 'Minh'],
    preset: PRESETS.hcmut1,
  });
  const minh = await threeOfFourSubmitted(room);
  const { status } = room.host;

  await test.step('three submissions make Proceed available instead of Generate', async () => {
    await status.expectStatus('Minh', 'Not Started');
    await expect(status.generateButton).toBeEnabled();
    await expect(status.generateButton).toHaveText('Proceed with Submitted Participants');
  });

  await test.step('the confirmation warns that pending members will not take part', async () => {
    await status.generateButton.click();
    await expect(status.proceedDialog()).toContainText(
      /not submitted will not take part in this round/,
    );
    await expect(status.proceedDialog()).toContainText('wait for the next round');
  });

  await test.step('after confirming, the three submitters receive the deck', async () => {
    await status
      .proceedDialog()
      .getByRole('button', { name: 'Proceed with Submitted Participants' })
      .click();
    for (const person of [room.host, room.guests[0]!, room.guests[1]!]) {
      await person.page.waitForURL(new RegExp(`/room/${room.code}/deck`));
      await expect(person.deck.root).toBeVisible();
    }
  });

  await test.step('Minh stays in the room, waits for the next round and sees no deck', async () => {
    await expect(minh.deck.root).toHaveCount(0);
    await expect(minh.page.getByText('you will join the next one')).toBeVisible();
    // Minh is still a room member.
    await expect(minh.lobby.participants).toContainText('Minh');
  });
});

/**
 * Spec v1.1 FR-25 / TC_EP2_58: the confirmation must name the pending members by nickname.
 * The dialog currently shows counts only ("1 participant who has not submitted…"), so this is
 * expected to fail until the frontend is fixed. `test.fail` keeps the suite green and turns red
 * when the defect is fixed, as a reminder to delete the annotation.
 */
test('Proceed confirmation names the pending member (FR-25)', async ({ openRoom }) => {
  test.fail(true, 'FR-25: the Proceed dialog does not name pending participants yet');
  const room = await openRoom({
    host: 'Thy',
    guests: ['Bao', 'An', 'Minh'],
    preset: PRESETS.hcmut1,
  });
  await threeOfFourSubmitted(room);
  await room.host.status.generateButton.click();
  await expect(room.host.status.proceedDialog()).toContainText('Minh');
});

/**
 * E2E-04b – AC-04.4, VE-02, BR-06
 * Test plan: TC_EP2_56
 * With fewer than three submissions neither Generate nor Proceed is available.
 */
test('with only two of three submitted the Host cannot generate or proceed', async ({
  openRoom,
}) => {
  const room = await openRoom({ host: 'Thy', guests: ['Bao', 'An'], preset: PRESETS.hcmut1 });
  await room.startRound();
  await room.submitCriteria(room.host, OPEN_CRITERIA);
  await room.submitCriteria(room.guests[0]!, OPEN_CRITERIA);

  await room.host.status.expectStatus('An', 'Not Started');
  await expect(room.host.status.generateButton).toBeDisabled();
  await expect(room.host.page).toHaveURL(new RegExp(`/room/${room.code}/status`));
});
