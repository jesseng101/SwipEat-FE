import { PRESETS } from '../support/env';
import { expect, test } from '../support/fixtures';
import { OPEN_CRITERIA, type Participant, type Room } from '../support/room';

/**
 * E2E-11 – connection loss: grace period, reconnect, timeout (BR-36, BR-37, FR-20, FR-21).
 * A lost connection is simulated by closing the person's tab; coming back is a new tab of the
 * same browser session. The grace period is 60 s, so the timeout tests wait a little longer.
 */
async function threeSubmitted(room: Room) {
  await room.startRound();
  for (const person of room.everyone) await room.submitCriteria(person, OPEN_CRITERIA);
}

async function closeTab(person: Participant) {
  await person.page.close();
}

test('a person who drops out is shown as Reconnecting, stays counted, and comes back with the same state', async ({
  openRoom,
}) => {
  const room = await openRoom({ host: 'Thy', guests: ['Bao', 'An'], preset: PRESETS.hcmut1 });
  const bao = room.guests[0]!;
  await threeSubmitted(room);
  const { status } = room.host;

  await closeTab(bao);

  await test.step('TC_EP2_69: Reconnecting, still Submitted, still counted, Host can still Generate', async () => {
    await expect(status.row('Bao')).toContainText('Reconnecting');
    await status.expectStatus('Bao', 'Submitted');
    await expect(room.host.page.getByText('3 of 3 participants submitted.')).toBeVisible();
    await expect(status.generateButton).toBeEnabled();
  });

  await test.step('TC_EP2_47, 53: coming back clears Reconnecting and restores the state', async () => {
    const back = await bao.context.newPage();
    await back.goto(`/room/${room.code}/status`);
    await back.waitForURL(new RegExp(`/room/${room.code}/status`));
    await expect(status.row('Bao')).not.toContainText('Reconnecting');
    await status.expectStatus('Bao', 'Submitted');
    await expect(back.getByText('3 of 3 participants submitted.')).toBeVisible();
  });
});

test('a person who is away for more than 60 s is removed from the round and rejoins as a new person', async ({
  openRoom,
}) => {
  test.setTimeout(240_000);
  const room = await openRoom({
    host: 'Thy',
    guests: ['Bao', 'An', 'Minh'],
    preset: PRESETS.hcmut1,
  });
  await room.startRound();
  for (const person of room.everyone) await room.submitCriteria(person, OPEN_CRITERIA);
  const minh = room.guests[2]!;
  await expect(room.host.page.getByText('4 of 4 participants submitted.')).toBeVisible();

  await closeTab(minh);
  await expect(room.host.status.row('Minh')).toContainText('Reconnecting');

  // TC_EP2_48, 62: after the grace period Minh and their criteria are gone, the round goes on.
  await expect(room.host.status.row('Minh')).toHaveCount(0, { timeout: 120_000 });
  await expect(room.host.page.getByText('3 of 3 participants submitted.')).toBeVisible();
  await expect(room.host.status.generateButton).toBeEnabled();

  // Using the old session again does not bring Minh back into the round.
  const back = await minh.context.newPage();
  await back.goto(`/room/${room.code}/status`);
  await expect(back.getByTestId('group-participants')).toHaveCount(0);
  await expect(room.host.status.row('Minh')).toHaveCount(0);
});

test('when the Host drops out for more than 60 s the longest-connected person becomes Host', async ({
  openRoom,
}) => {
  test.setTimeout(240_000);
  const room = await openRoom({ host: 'Thy', guests: ['Bao', 'An'], preset: PRESETS.hcmut1 });
  const bao = room.guests[0]!;
  const an = room.guests[1]!;
  await threeSubmitted(room);

  await closeTab(room.host);

  // TC_EP2_67: Bao joined first, so Bao becomes Host and can Cancel; An still does not.
  await expect(bao.status.cancelButton).toBeVisible({ timeout: 120_000 });
  await expect(an.status.cancelButton).toHaveCount(0);
  await expect(bao.status.row('Thy')).toHaveCount(0);
  await expect(bao.page.getByText('2 of 2 participants submitted.')).toBeVisible();
});
