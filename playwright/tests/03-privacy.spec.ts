import type { Page } from '@playwright/test';

import { PRESETS } from '../support/env';
import { expect, test } from '../support/fixtures';
import { OPEN_CRITERIA } from '../support/room';

/** Everything a page receives from the backend: REST bodies and Socket.IO frames. */
function recordTraffic(page: Page): string[] {
  const traffic: string[] = [];
  page.on('response', async (response) => {
    // The options endpoint lists every supported value for everybody; it is not a participant's choice.
    if (!response.url().includes('/api/v1/') || response.url().includes('/context/options')) return;
    try {
      traffic.push(await response.text());
    } catch {
      // the body is gone when the page navigates away; nothing to check then
    }
  });
  page.on('websocket', (socket) => {
    socket.on('framereceived', (frame) => traffic.push(String(frame.payload)));
  });
  return traffic;
}

/**
 * E2E-03 – AC-04.1, BR-13, NFR-04
 * Test plan: TC_EP2_37, 70
 * Bao submits distinctive criteria; neither the Host nor another Guest may ever see them.
 */
test('other participants, including the Host, see only status – never criteria values', async ({
  openRoom,
}) => {
  const room = await openRoom({ host: 'Thy', guests: ['Bao', 'An'], preset: PRESETS.hcmut1 });
  const [bao, an] = room.guests as [(typeof room.guests)[number], (typeof room.guests)[number]];
  const hostTraffic = recordTraffic(room.host.page);
  const anTraffic = recordTraffic(an.page);

  await room.startRound();
  await room.submitCriteria(bao, {
    radius: '5 km',
    budget: 'Premium',
    cuisines: ['Korean'],
    dietary: ['Halal'],
    allergies: ['Peanuts', 'Sesame'],
  });
  await room.submitCriteria(room.host, OPEN_CRITERIA);
  await room.submitCriteria(an, OPEN_CRITERIA);

  await test.step('the status screens show Bao as Submitted and nothing else about the choices', async () => {
    for (const viewer of [room.host, an]) {
      await viewer.status.expectStatus('Bao', 'Submitted');
      const text = await viewer.status.participants.innerText();
      for (const secret of ['Korean', 'Peanuts', 'Sesame', 'Halal', 'Premium', '5 km']) {
        expect(text, `status list shows "${secret}"`).not.toContain(secret);
      }
    }
  });

  await test.step('no REST response or socket frame reaching them carries Bao’s values', async () => {
    for (const traffic of [hostTraffic, anTraffic]) {
      const all = traffic.join('\n');
      for (const secret of ['PEANUTS', 'SESAME', 'KOREAN', 'HALAL', 'PREMIUM']) {
        expect(all, `traffic contains ${secret}`).not.toContain(secret);
      }
    }
  });
});
