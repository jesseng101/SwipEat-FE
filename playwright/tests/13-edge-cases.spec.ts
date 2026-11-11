import { PRESETS } from '../support/env';
import { expect, test } from '../support/fixtures';
import { OPEN_CRITERIA } from '../support/room';

/**
 * E2E-13 – edge cases around Start, No Match drafts, wording and the options on the form.
 * Test plan: TC_EP2_03, 107, 122, 130
 */
test('a participant in the grace period still counts: the Host can start the round', async ({
  openRoom,
}) => {
  const room = await openRoom({ host: 'Thy', guests: ['Bao', 'An'], preset: PRESETS.hcmut1 });
  const bao = room.guests[0]!;

  await bao.page.close();
  await expect(room.host.page.getByRole('list', { name: 'Participants' })).toContainText(
    'Reconnecting',
  );

  // TC_EP2_03: three people in the room, one of them Reconnecting: Start is still allowed.
  await expect(room.host.lobby.startButton).toBeEnabled();
  await room.host.lobby.start();
  await room.host.page.waitForURL(new RegExp(`/room/${room.code}/criteria`));

  // Bao comes back and lands inside the round.
  const back = await bao.context.newPage();
  await back.goto(`/room/${room.code}`);
  await back.waitForURL(new RegExp(`/room/${room.code}/criteria`));
});

test('No Match: a Guest who only edits (draft) blocks the retry until they submit again', async ({
  openRoom,
}) => {
  const room = await openRoom({ host: 'Thy', guests: ['Bao', 'An'], preset: PRESETS.ktxB });
  const bao = room.guests[0]!;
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
  await room.submitCriteria(bao, relaxed);
  await room.submitCriteria(room.guests[1]!, relaxed);
  await room.host.status.generateButton.click();
  await expect(room.host.status.noMatchTitle).toBeVisible();

  await bao.status.reviewCriteriaLink.click();
  await bao.page.waitForURL(new RegExp(`/room/${room.code}/criteria`));
  await bao.criteria.select('radiusKm', '3 km');

  // TC_EP2_107: the edit is only a draft, so one submission is missing again.
  await room.host.status.expectStatus('Bao', 'In Progress');
  await expect(room.host.status.generateButton).toBeDisabled();
  await expect(
    room.host.page.getByText(/must submit again before the host can retry/),
  ).toBeVisible();
});

test('wording: errors are readable sentences, not codes, and the form has no "None" option', async ({
  openRoom,
  browser,
}) => {
  const room = await openRoom({ host: 'Thy', guests: ['Bao', 'An'], preset: PRESETS.hcmut1 });
  await room.startRound();
  const bao = room.guests[0]!;

  await test.step('TC_EP2_122: a validation error and a nickname clash are plain sentences', async () => {
    await bao.criteria.select('radiusKm', '3 km');
    await bao.criteria.select('budget', 'No preference');
    await bao.criteria.submit();
    const validation = await bao.criteria.field('cuisines').getByRole('alert').innerText();
    expect(validation).toBe('Choose your cuisine preference.');

    const guest = await browser.newContext();
    const page = await guest.newPage();
    await page.goto(`/join/${room.code}`);
    await page.locator('#join-nickname').fill('Bao');
    await page.getByRole('button', { name: 'Join room' }).click();
    const alert = await page.getByRole('alert').first().innerText();
    expect(alert).not.toMatch(/[A-Z]{3,}_[A-Z_]+|stack|prisma|sql|500/i);
    expect(alert.length).toBeGreaterThan(10);
    await guest.close();
  });

  await test.step('TC_EP2_130: the form offers no "None" or "No restrictions" label for dietary or allergies', async () => {
    for (const name of ['dietary', 'allergies'] as const) {
      await expect(bao.criteria.field(name).getByText(/^(none|no restrictions?)$/i)).toHaveCount(0);
    }
  });
});
