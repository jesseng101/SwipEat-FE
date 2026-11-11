import { PRESETS } from '../support/env';
import { expect, test } from '../support/fixtures';
import { OPEN_CRITERIA } from '../support/room';

/**
 * E2E-06 – AC-03.1, AC-03.3, BR-11, BR-12, NFR-09
 * Test plan: TC_EP2_45, 46, 49, 50
 */
test.describe('Refresh and several tabs', () => {
  test('a saved draft survives a refresh and comes back filled in', async ({ openRoom }) => {
    const room = await openRoom({ host: 'Thy', guests: ['Bao', 'An'], preset: PRESETS.hcmut1 });
    const bao = room.guests[0]!;
    await room.startRound();

    await bao.criteria.choose('radiusKm', '5 km');
    await bao.criteria.choose('allergies', 'Soy');
    await bao.criteria.saveDraftButton.click();
    await expect(bao.criteria.saveStatus).toContainText('Draft saved.');

    await bao.page.reload();
    await expect(bao.criteria.form).toBeVisible();
    await expect(
      bao.criteria.field('radiusKm').getByRole('radio', { name: '5 km', exact: true }),
    ).toBeChecked();
    await expect(
      bao.criteria.field('allergies').getByRole('checkbox', { name: 'Soy', exact: true }),
    ).toBeChecked();
  });

  test('after submitting, a refresh returns to the status screen with the same status', async ({
    openRoom,
  }) => {
    const room = await openRoom({ host: 'Thy', guests: ['Bao', 'An'], preset: PRESETS.hcmut1 });
    const bao = room.guests[0]!;
    await room.startRound();
    await room.submitCriteria(bao, OPEN_CRITERIA);

    await bao.page.reload();
    await bao.page.waitForURL(new RegExp(`/room/${room.code}/status`));
    await bao.status.expectStatus('Bao', 'Submitted');
  });

  test('a second tab of the same session shows the same draft and does not duplicate it', async ({
    openRoom,
  }) => {
    const room = await openRoom({ host: 'Thy', guests: ['Bao', 'An'], preset: PRESETS.hcmut1 });
    const bao = room.guests[0]!;
    await room.startRound();
    // The Host submits first, so the Host sits on the status screen and sees Bao live.
    await room.submitCriteria(room.host, OPEN_CRITERIA);
    await bao.criteria.choose('radiusKm', '10 km');
    await bao.criteria.saveDraftButton.click();
    await expect(bao.criteria.saveStatus).toContainText('Draft saved.');

    const secondTab = await bao.newTab();
    await secondTab.goto(`/room/${room.code}/criteria`);
    await expect(
      secondTab.getByTestId('criteria-radiusKm').getByRole('radio', { name: '10 km', exact: true }),
    ).toBeChecked();

    // Bao still counts once, as In Progress, on the Host's status screen.
    await expect(room.host.status.row('Bao')).toHaveCount(1);
    await room.host.status.expectStatus('Bao', 'In Progress');
  });
});
