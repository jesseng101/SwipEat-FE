import { PRESETS } from '../support/env';
import { expect, test } from '../support/fixtures';
import { OPEN_CRITERIA, type Participant, type Room } from '../support/room';

async function allSubmitted(room: Room, members: Participant[]) {
  await room.startRound();
  for (const person of members) await room.submitCriteria(person, OPEN_CRITERIA);
}

/**
 * E2E-10a – Host cancels the round, everybody goes back live.
 * Test plan: TC_EP2_64, 133
 */
test('Host cancels the round: a confirmation first, then everybody is back in the Lobby without a refresh', async ({
  openRoom,
}) => {
  const room = await openRoom({ host: 'Thy', guests: ['Bao', 'An'], preset: PRESETS.hcmut1 });
  await room.startRound();
  await room.submitCriteria(room.host, OPEN_CRITERIA);
  await room.submitCriteria(room.guests[0]!, OPEN_CRITERIA);

  await room.host.status.cancelButton.click();
  const dialog = room.host.status.proceedDialog();
  await expect(dialog).toContainText('Cancel this round?');
  await dialog.getByRole('button', { name: 'Cancel Round and Return to Lobby' }).click();

  for (const person of room.everyone) {
    await person.page.waitForURL(new RegExp(`/room/${room.code}$`));
    await expect(person.page.getByTestId('context-entry-badge')).toBeVisible();
  }
  // The round is gone for good: the Host can start a fresh one.
  await expect(room.host.lobby.startButton).toBeEnabled();
});

/**
 * E2E-10b – a Guest leaves before Generate.
 * Test plan: TC_EP2_61, 126
 */
test('a Guest leaves before Generate: they disappear from the status and the count is recalculated', async ({
  openRoom,
}) => {
  const room = await openRoom({
    host: 'Thy',
    guests: ['Bao', 'An', 'Minh'],
    preset: PRESETS.hcmut1,
  });
  await allSubmitted(room, room.everyone);
  const minh = room.guests[2]!;
  await expect(room.host.page.getByText('4 of 4 participants submitted.')).toBeVisible();

  await minh.leaveRoom(room.code);

  await expect(room.host.page.getByText('3 of 3 participants submitted.')).toBeVisible();
  await expect(room.host.status.row('Minh')).toHaveCount(0);
  await expect(room.host.status.generateButton).toBeEnabled();
  await expect(room.host.status.generateButton).toHaveText('Generate Master Deck');
});

/**
 * E2E-10c – the Host leaves and hands over.
 * Test plan: TC_EP2_66, 126
 */
test('the Host leaves and picks a successor: the new Host can Generate straight away', async ({
  openRoom,
}) => {
  const room = await openRoom({
    host: 'Thy',
    guests: ['Bao', 'An', 'Minh'],
    preset: PRESETS.hcmut1,
  });
  const bao = room.guests[0]!;
  await allSubmitted(room, room.everyone);

  await room.host.leaveRoom(room.code, bao);

  // Bao has the Host buttons without a refresh; the old Host and their criteria are gone.
  await expect(bao.status.generateButton).toBeVisible();
  await expect(bao.status.cancelButton).toBeVisible();
  await expect(bao.status.row('Thy')).toHaveCount(0);
  await expect(bao.page.getByText('3 of 3 participants submitted.')).toBeVisible();
  await expect(bao.status.generateButton).toBeEnabled();
});

/**
 * E2E-10d – deep links go to the screen that matches the state (contract §6.9).
 * Test plan: TC_EP2_51
 */
test('opening a room link directly lands on the screen that matches the state', async ({
  openRoom,
}) => {
  const room = await openRoom({ host: 'Thy', guests: ['Bao', 'An'], preset: PRESETS.hcmut1 });
  const [bao, an] = room.guests as [Participant, Participant];
  await room.startRound();
  await room.submitCriteria(room.host, OPEN_CRITERIA);
  await room.submitCriteria(bao, OPEN_CRITERIA);

  await test.step('submitted: /criteria goes to the status screen', async () => {
    await bao.page.goto(`/room/${room.code}/criteria`);
    await bao.page.waitForURL(new RegExp(`/room/${room.code}/status`));
  });

  await test.step('not submitted: /status goes to the criteria form', async () => {
    await an.page.goto(`/room/${room.code}/status`);
    await an.page.waitForURL(new RegExp(`/room/${room.code}/criteria`));
    await expect(an.criteria.form).toBeVisible();
  });

  await test.step('after the deck is ready: /criteria and /status go to the deck', async () => {
    await room.submitCriteria(an, OPEN_CRITERIA);
    await room.host.status.generateButton.click();
    await room.host.page.waitForURL(new RegExp(`/room/${room.code}/deck`));
    await bao.page.goto(`/room/${room.code}/criteria`);
    await bao.page.waitForURL(new RegExp(`/room/${room.code}/deck`));
    await bao.page.goto(`/room/${room.code}/status`);
    await bao.page.waitForURL(new RegExp(`/room/${room.code}/deck`));
  });
});
