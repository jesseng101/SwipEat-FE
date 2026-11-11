import type { Page } from '@playwright/test';

import { PRESETS } from '../support/env';
import { expect, test } from '../support/fixtures';
import { OPEN_CRITERIA, Participant } from '../support/room';
import { CreateRoomScreen, JoinRoomScreen } from '../pages/screens';

const PHONE = { width: 375, height: 812 };

async function expectNoHorizontalScroll(page: Page, where: string) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow, `${where} scrolls sideways on a 375 px screen`).toBeLessThanOrEqual(0);
}

/**
 * E2E-07 – NFR-02
 * Test plan: TC_EP2_121
 * The Host and a Guest use a phone-sized viewport; the third participant uses a desktop one.
 */
test('criteria form and status screen fit a 375 px phone and stay usable', async ({ browser }) => {
  const host = await Participant.open(browser, 'Thy', { viewport: PHONE });
  const bao = await Participant.open(browser, 'Bao', { viewport: PHONE });
  const an = await Participant.open(browser, 'An');
  try {
    const code = await new CreateRoomScreen(host.page).createRoom('Thy', PRESETS.hcmut1);
    await new JoinRoomScreen(bao.page).join(code, 'Bao');
    await new JoinRoomScreen(an.page).join(code, 'An');

    await expectNoHorizontalScroll(host.page, 'Lobby');
    await host.lobby.start();
    await host.page.waitForURL(new RegExp(`/room/${code}/criteria`));
    await bao.page.waitForURL(new RegExp(`/room/${code}/criteria`));
    await expect(host.criteria.form).toBeVisible();
    await expectNoHorizontalScroll(host.page, 'Criteria form');

    // The submit button is reachable and works on the phone.
    await host.criteria.fill(OPEN_CRITERIA);
    await host.criteria.submitButton.scrollIntoViewIfNeeded();
    await host.criteria.submit();
    await host.page.waitForURL(new RegExp(`/room/${code}/status`));
    await expectNoHorizontalScroll(host.page, 'Status screen');
    await expect(host.status.participants).toBeVisible();
  } finally {
    await Promise.all([host.close(), bao.close(), an.close()]);
  }
});
