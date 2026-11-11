import { PRESETS } from '../support/env';
import { expect, test } from '../support/fixtures';
import { OPEN_CRITERIA } from '../support/room';

/**
 * E2E-09 – the Lobby entry state and the group status screen, live.
 * Test plan: TC_EP2_11, 54, 55, 59, 60
 */
test('the Lobby badge follows the round: unavailable, available, in progress, completed', async ({
  openRoom,
}) => {
  const room = await openRoom({ host: 'Thy', guests: ['Bao'], preset: PRESETS.hcmut1 });
  const badge = room.host.page.getByTestId('context-entry-badge');

  await test.step('(a) fewer than 3 people: unavailable, with a reason', async () => {
    await expect(badge).toHaveAttribute('data-state', 'unavailable');
    await expect(room.host.lobby.startButton).toBeDisabled();
    await expect(room.host.lobby.startReason).toBeVisible();
  });

  await test.step('(b) three people, not started: available', async () => {
    await room.join('An');
    await expect(badge).toHaveAttribute('data-state', 'available');
    await expect(room.host.lobby.startButton).toBeEnabled();
  });

  let late!: Awaited<ReturnType<typeof room.join>>;
  await test.step('(c) collecting: in progress (seen by a person who joins late and stays in the Lobby)', async () => {
    await room.host.lobby.start();
    await room.host.page.waitForURL(new RegExp(`/room/${room.code}/criteria`));
    late = await room.join('Hoa');
    await expect(late.page.getByTestId('context-entry-badge')).toHaveAttribute(
      'data-state',
      'in-progress',
    );
  });

  await test.step('(d) the deck is ready: completed', async () => {
    for (const person of [room.host, ...room.guests.filter((guest) => guest !== late)]) {
      await room.submitCriteria(person, OPEN_CRITERIA);
    }
    await room.host.status.generateButton.click();
    await room.host.page.waitForURL(new RegExp(`/room/${room.code}/deck`));
    await expect(late.page.getByTestId('context-entry-badge')).toHaveAttribute(
      'data-state',
      'completed',
    );
  });
});

test('the status screen is live: order, four states, no criteria values, no refresh needed', async ({
  openRoom,
}) => {
  const room = await openRoom({
    host: 'Thy',
    guests: ['Bao', 'An', 'Minh'],
    preset: PRESETS.hcmut1,
  });
  const [bao, an] = room.guests as [(typeof room.guests)[0], (typeof room.guests)[0]];
  await room.startRound();
  await room.submitCriteria(room.host, OPEN_CRITERIA);
  const { status } = room.host;

  await test.step('TC_EP2_54: Host first, then in join order; Not Started for everybody else', async () => {
    await expect(status.participants.getByRole('listitem')).toHaveText([
      /Thy.*Host.*Submitted/,
      /Bao.*Not Started/,
      /An.*Not Started/,
      /Minh.*Not Started/,
    ]);
  });

  await test.step('TC_EP2_55: a draft and a submission show up without a refresh', async () => {
    await bao.criteria.select('radiusKm', '5 km');
    await bao.criteria.saveDraftButton.click();
    await expect(bao.criteria.saveStatus).toContainText('Draft saved.');
    await status.expectStatus('Bao', 'In Progress');
    await room.submitCriteria(an, OPEN_CRITERIA);
    await status.expectStatus('An', 'Submitted');
    await expect(room.host.page.getByText('2 of 4 participants submitted.')).toBeVisible();
  });

  await test.step('privacy: the screen shows no criteria values of other people', async () => {
    const text = await status.root.innerText();
    expect(text).not.toMatch(/5 km|Vegan|Halal|Korean|Moderate/);
  });
});

test('a Guest has no Generate or Cancel and can edit the own criteria from the status screen', async ({
  openRoom,
}) => {
  const room = await openRoom({ host: 'Thy', guests: ['Bao', 'An'], preset: PRESETS.hcmut1 });
  const bao = room.guests[0]!;
  await room.startRound();
  await room.submitCriteria(room.host, OPEN_CRITERIA);
  await room.submitCriteria(bao, { ...OPEN_CRITERIA, radius: '5 km' });

  await test.step('TC_EP2_59: no Generate and no Cancel for a Guest', async () => {
    await expect(bao.status.root).toBeVisible();
    await expect(bao.status.generateButton).toHaveCount(0);
    await expect(bao.status.cancelButton).toHaveCount(0);
    await expect(bao.page.getByText('Waiting for the host to continue.')).toBeVisible();
  });

  await test.step('TC_EP2_60: Edit My Criteria opens the form with the saved values; saving makes the status In Progress', async () => {
    await bao.status.editCriteriaLink.click();
    await bao.page.waitForURL(new RegExp(`/room/${room.code}/criteria`));
    await expect(
      bao.criteria.field('radiusKm').getByRole('radio', { name: '5 km', exact: true }),
    ).toBeChecked();
    await bao.criteria.select('radiusKm', '10 km');
    // Editing a submitted record turns it into a draft on the server; the Host sees it live.
    await room.host.status.expectStatus('Bao', 'In Progress');
  });
});
