import { PRESETS } from '../support/env';
import { expect, test } from '../support/fixtures';

/**
 * E2E-08 – the personal criteria form (WF-02).
 * Test plan: TC_EP2_17, 24, 25, 28, 34
 */
test.describe('Personal criteria form', () => {
  test('shows every WF-02 component and the strict-exclusion explanation', async ({ openRoom }) => {
    const room = await openRoom({ host: 'Thy', guests: ['Bao', 'An'], preset: PRESETS.hcmut1 });
    await room.startRound();
    const { criteria } = room.guests[0]!;

    // Radius 1/3/5/10/15 km, one choice.
    const radii = criteria.field('radiusKm').getByRole('radio');
    await expect(radii).toHaveCount(5);
    for (const label of ['1 km', '3 km', '5 km', '10 km', '15 km'])
      await expect(
        criteria.field('radiusKm').getByRole('radio', { name: label, exact: true }),
      ).toBeAttached();
    // Budget: No preference, Budget, Moderate, Premium.
    await expect(criteria.field('budget').getByRole('radio')).toHaveCount(4);
    // Cuisines: 11 kinds plus No preference.
    await expect(criteria.field('cuisines').getByRole('checkbox')).toHaveCount(12);
    await expect(criteria.field('dietary').getByRole('checkbox')).toHaveCount(4);
    await expect(criteria.field('allergies').getByRole('checkbox')).toHaveCount(9);

    // TC_EP2_34
    await expect(room.guests[0]!.page.getByText(/strict exclusions/i)).toBeVisible();
    await expect(criteria.saveDraftButton).toBeVisible();
    await expect(criteria.submitButton).toBeVisible();
  });

  test('Submit without a cuisine is blocked and No preference is exclusive', async ({
    openRoom,
  }) => {
    const room = await openRoom({ host: 'Thy', guests: ['Bao', 'An'], preset: PRESETS.hcmut1 });
    await room.startRound();
    const bao = room.guests[0]!;
    const { criteria, page } = bao;

    await test.step('TC_EP2_24: no cuisine selected → Submit does not go through', async () => {
      await criteria.select('radiusKm', '3 km');
      await criteria.select('budget', 'No preference');
      await criteria.submit();
      await expect(criteria.field('cuisines').getByRole('alert')).toContainText(
        /Choose your cuisine preference/,
      );
      await expect(page).toHaveURL(new RegExp(`/room/${room.code}/criteria`));
    });

    await test.step('TC_EP2_25: No preference clears the others, a cuisine clears No preference', async () => {
      const cuisines = criteria.field('cuisines');
      const noPref = cuisines.getByRole('checkbox', { name: 'No preference', exact: true });
      await criteria.select('cuisines', 'Korean');
      await criteria.choose('cuisines', 'No preference');
      await expect(noPref).toBeChecked();
      await expect(
        cuisines.getByRole('checkbox', { name: 'Korean', exact: true }),
      ).not.toBeChecked();
      await criteria.choose('cuisines', 'Thai');
      await expect(cuisines.getByRole('checkbox', { name: 'Thai', exact: true })).toBeChecked();
      await expect(noPref).not.toBeChecked();
    });
  });

  test('every cuisine, dietary and allergy option can be submitted and comes back after reload', async ({
    openRoom,
  }) => {
    const room = await openRoom({ host: 'Thy', guests: ['Bao', 'An'], preset: PRESETS.hcmut1 });
    await room.startRound();
    const bao = room.guests[0]!;
    const { criteria, page } = bao;

    await criteria.select('radiusKm', '3 km');
    await criteria.select('budget', 'Moderate');
    for (const [name, skip] of [
      ['cuisines', 'No preference'],
      ['dietary', ''],
      ['allergies', ''],
    ] as const) {
      const boxes = criteria.field(name).getByRole('checkbox');
      const count = await boxes.count();
      for (let i = 0; i < count; i++) {
        const box = boxes.nth(i);
        const label = (await criteria.field(name).locator('label').nth(i).innerText()).trim();
        if (label === skip) continue;
        await criteria.field(name).locator('label').nth(i).click();
        await expect(box).toBeChecked();
      }
    }
    await criteria.submit();
    await page.waitForURL(new RegExp(`/room/${room.code}/status`));

    await page.goto(`/room/${room.code}/criteria?edit=true`);
    await expect(criteria.form).toBeVisible();
    await expect(criteria.field('cuisines').getByRole('checkbox', { checked: true })).toHaveCount(
      11,
    );
    await expect(criteria.field('dietary').getByRole('checkbox', { checked: true })).toHaveCount(4);
    await expect(criteria.field('allergies').getByRole('checkbox', { checked: true })).toHaveCount(
      9,
    );
  });

  /**
   * Contract §10.2 #12 (BA, WF-08): the "demo data, not a food-safety guarantee" notice must show
   * before people rely on dietary or allergy choices. It is only on the deck screen today.
   * Expected to fail until the criteria form shows it; delete the annotation then.
   */
  test('the demo-data notice is shown on the criteria form (TC_EP2_139)', async ({ openRoom }) => {
    test.fail(true, 'TC_EP2_139: the criteria form has no demo-data notice yet');
    const room = await openRoom({ host: 'Thy', guests: ['Bao', 'An'], preset: PRESETS.hcmut1 });
    await room.startRound();
    await expect(
      room.guests[0]!.page.getByText(/fictional|demo data|not a food.safety/i),
    ).toBeVisible();
  });
});
