import { PRESETS } from '../support/env';
import { expect, test } from '../support/fixtures';

/**
 * E2E-02 – AC-01.2, AC-01.3, VE-01, VE-03
 * Test plan: TC_EP2_04, 06, 11
 */
test.describe('Starting Context Collection', () => {
  test('with only two participants the Host cannot start and sees why', async ({ openRoom }) => {
    const room = await openRoom({ host: 'Thy', guests: ['Bao'], preset: PRESETS.hcmut1 });

    await expect(room.host.lobby.startButton).toBeDisabled();
    await expect(room.host.lobby.startReason).toContainText(/3|three/i);
    // Nothing moved: the Host is still in the Lobby.
    await expect(room.host.page).toHaveURL(new RegExp(`/room/${room.code}$`));
  });

  test('a Guest has no Start button and waits for the Host', async ({ openRoom }) => {
    const room = await openRoom({ host: 'Thy', guests: ['Bao', 'An'], preset: PRESETS.hcmut1 });
    const guest = room.guests[0]!;

    await expect(guest.lobby.guestWaitingMessage).toBeVisible();
    await expect(guest.lobby.startButton).toHaveCount(0);
  });

  test('the third participant enables Start for the Host', async ({ openRoom }) => {
    const room = await openRoom({ host: 'Thy', guests: ['Bao'], preset: PRESETS.hcmut1 });
    await expect(room.host.lobby.startButton).toBeDisabled();

    await room.join('An');
    // No refresh: the Lobby updates in real time (FR-20).
    await expect(room.host.lobby.startButton).toBeEnabled();
  });
});
