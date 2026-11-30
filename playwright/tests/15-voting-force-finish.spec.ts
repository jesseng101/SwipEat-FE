import { API_URL, PRESETS } from '../support/env';
import { expect, test } from '../support/fixtures';
import { reachVoting, submitVote, swipeAll } from '../support/voting';

test.describe('Epic 4 Host Force Finish against the real backend', () => {
  // This spec needs the Epic 4 routes. Keep the earlier voting suite runnable against Epic 3.
  test.skip(process.env.E2E_EPIC4 !== '1', 'Set E2E_EPIC4=1 with the Epic 4 backend running');

  for (const race of [false, true]) {
    test(
      race ? 'converges when the last ballot races Force Finish' : 'commits two accepted ballots',
      async ({ openRoom }) => {
        const room = await openRoom({ host: 'Thy', guests: ['Bao', 'An'], preset: PRESETS.hcmut1 });
        const [host, first, last] = room.everyone;
        if (!host || !first || !last) throw new Error('Expected three participants');
        await reachVoting(room);
        await swipeAll(host);
        await submitVote(host);
        await swipeAll(first);
        await submitVote(first);
        const forceButton = host.page.getByRole('button', { name: 'Force Finish' });
        await expect(forceButton).toBeVisible();
        await expect(first.page.getByRole('button', { name: 'Force Finish' })).toHaveCount(0);
        if (race) {
          await swipeAll(last);
          await last.page.getByRole('button', { name: 'Submit Vote', exact: true }).click();
        }

        const isForcePost = (request: { url(): string; method(): string }) =>
          request.url().endsWith('/round/force-finish') && request.method() === 'POST';
        let releaseForce: () => void = () => undefined;
        const gate = new Promise<void>((resolve) => {
          releaseForce = resolve;
        });
        let serverStatus: number | undefined;
        if (race) {
          await host.page.route('**/round/force-finish', async (route) => {
            const request = route.request();
            if (!isForcePost(request)) return route.continue();
            await gate;
            // The browser can cancel its request when the room event navigates to Result.
            // Send the captured POST independently so the server still handles both writes.
            const response = await host.context.request.fetch(request);
            serverStatus = response.status();
            await route.fulfill({ response }).catch(() => {
              // The response can no longer reach the old page after navigation.
            });
          });
        }

        await forceButton.click();
        await expect(host.page.getByRole('dialog')).toContainText('2 of 3 votes would be counted');
        const forceReady = race
          ? host.page.waitForRequest(isForcePost)
          : host.page.waitForResponse((response) => isForcePost(response.request()));
        await host.page.getByRole('button', { name: 'Force Finish Now' }).click();
        await forceReady;
        let expectedTrigger = 'HOST_FORCE_FINISH';
        let expectedCount = 2;
        if (race) {
          const lastPost = last.page.waitForRequest(
            (request) => request.url().endsWith('/voting/ballot') && request.method() === 'POST',
          );
          await last.page.getByRole('button', { name: 'Confirm Submit' }).click();
          await lastPost;
          releaseForce();
          await expect.poll(() => serverStatus).toBeDefined();
          expect([200, 201]).toContain(serverStatus);
          if (serverStatus === 200) {
            expectedTrigger = 'ALL_SUBMITTED';
            expectedCount = 3;
          }
        } else {
          const response = await forceReady;
          expect('status' in response && response.status()).toBe(201);
        }

        const { participantToken } = await host.session(room.code);
        const response = await host.context.request.get(
          `${API_URL}/api/v1/rooms/${room.code}/round/result`,
          { headers: { Authorization: `Bearer ${participantToken}` } },
        );
        expect(response.ok()).toBe(true);
        expect(await response.json()).toMatchObject({
          trigger: expectedTrigger,
          acceptedVoterCount: expectedCount,
          includedVoterCount: 3,
        });
        await expect(host.page).toHaveURL(new RegExp(`/room/${room.code}/result$`));
        await expect(first.page).toHaveURL(new RegExp(`/room/${room.code}/result$`));
      },
    );
  }
});
