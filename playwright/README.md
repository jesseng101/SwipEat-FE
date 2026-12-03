# SwipEat real-backend browser tests (Playwright)

Browser tests for the EPIC 2 main flows (task E2-T20). They drive the real frontend and the real backend with several isolated browser contexts at once – one per participant, like separate phones – so they cover what the Vitest tests with mocks cannot: real-time updates, several users, refresh and a real deck.

The Vitest tests in `e2e/` and `src/` are unchanged; `npm test` does not run these.

## Run

```bash
# against the staging deployment (nothing to start locally)
E2E_ENV=staging npm run test:playwright           # PowerShell: $env:E2E_ENV='staging'; npm run test:playwright

# against a local stack: backend on :4000 (seeded: npm run db:seed) and `npm run dev` on :5173
npm run test:playwright

npm run test:playwright:report                    # open the HTML report of the last run
```

| Variable          | Meaning                                         | Default                                               |
| ----------------- | ----------------------------------------------- | ----------------------------------------------------- |
| `E2E_ENV=staging` | use the staging frontend and backend            | local                                                 |
| `E2E_BASE_URL`    | frontend under test                             | `http://localhost:5173` (staging: the Vercel project) |
| `E2E_API_URL`     | backend, only used to wake it up before the run | `http://localhost:4000` (staging: the Render service) |

- Locally the installed **Google Chrome** is used (no browser download). In CI run `npx playwright install --with-deps chromium`; the bundled Chromium is used when `CI` is set.
- The staging backend sleeps when idle; `global-setup.ts` calls `/api/v1/health` first and waits up to a minute and a half.
- Every scenario creates its own rooms, so runs can be repeated and nothing needs cleanup. Scenarios run one at a time (each opens 2–4 browsers).
- Failures keep a screenshot, a video and a trace under `artifacts/playwright/` (`npx playwright show-trace <trace.zip>`).

## Scenarios

| Spec                  | What it proves                                                                                                                                             | Test plan ids                                                       |
| --------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------- |
| `01-main-flow`        | Host + 2 Guests: start → submit → generate → the same 20 places in the same order; demo notice; form locked                                                | AC-01.1, 02.1, 06.6, 10.1, 02.6 · TC_EP2_01, 18, 77, 85, 86, 88, 41 |
| `02-start-guards`     | < 3 people: Start disabled with a reason; a Guest cannot start; the 3rd person enables Start live                                                          | AC-01.2, 01.3 · TC_EP2_04, 06                                       |
| `03-privacy`          | the Host and other Guests see only status; no REST body or socket frame carries another person's values                                                    | AC-04.1, BR-13 · TC_EP2_37, 70                                      |
| `04-proceed`          | 3 of 4 submitted: Proceed + confirmation, the pending member waits and gets no deck; < 3: blocked                                                          | AC-04.2–04.4 · TC_EP2_56, 58, 95                                    |
| `05-no-match-retry`   | no match is shown, nothing is relaxed, an unchanged retry is blocked, a change allows the retry                                                            | AC-07.1–07.3 · TC_EP2_102–106                                       |
| `06-recovery`         | a draft survives a refresh; a submitted person returns to status; a second tab shows the same draft                                                        | AC-03.1, 03.3 · TC_EP2_45, 46, 49                                   |
| `07-mobile`           | criteria form and status screen fit 375 px without sideways scrolling                                                                                      | NFR-02 · TC_EP2_121                                                 |
| `08-criteria-form`    | every WF-02 option, strict-exclusion text, Submit blocked without a cuisine, exclusive No preference, all options submit; the demo-data notice on the form | TC_EP2_17, 24, 25, 28, 34, 139                                      |
| `09-status-and-lobby` | Lobby badge in the four states; status screen order, four states and live updates; a Guest has no Generate/Cancel and can edit                             | TC_EP2_11, 54, 55, 59, 60                                           |
| `10-round-lifecycle`  | Cancel with confirmation, a Guest leaves, the Host leaves and hands over, deep links                                                                       | TC_EP2_51, 61, 64, 66, 126, 133                                     |
| `11-disconnect`       | Reconnecting and coming back; away > 60 s is removed; Host away > 60 s hands the room over (these wait about 70 s)                                         | TC_EP2_47–48, 62, 67, 69                                            |
| `12-generate-twice`   | Generate in two Host tabs at once: no error, one deck for everybody                                                                                        | TC_EP2_90, 91, 145                                                  |
| `13-edge-cases`       | Start while someone is in the grace period; a draft after No Match blocks the retry; plain-language errors; no "None" option for dietary/allergies         | TC_EP2_03, 107, 122, 130                                            |

Not automated here (need a database edit or a controlled failure): room expiry and closure, generation failure, grace-period timing. They stay in the manual test plan.

## Layout

```
playwright/
  pages/screens.ts      page objects: Create, Join, Lobby, Criteria, Status, Deck
  support/room.ts       Participant (one browser context) and Room (Host + Guests)
  support/fixtures.ts   `openRoom` fixture: creates a room and closes every context afterwards
  support/env.ts        URLs and the preset reference points
  tests/*.spec.ts       the scenarios above
```

Selectors use the existing `data-testid` attributes (`criteria-form`, `group-generate`, `deck-ready-page`, …) and accessible roles and names. A new screen should add a `data-testid` rather than rely on text.

## Known issues the suite reports

- **Leave in a round goes through the API** – the criteria, status and deck screens now have a Leave button (`data-testid="round-leave-button"`, contract §10.2 #15, QC B5), but `10-round-lifecycle` still leaves with `DELETE /participants/me`. Add a scenario that clicks the button and confirms the dialog (Guest, Host with transfer, lone Host).
- **Intermittent: Submit stays on the form (QC B2)** – the person who just pressed Submit could end on `/room/:code/criteria?edit=true` showing "Submitted" instead of moving to the status screen. The FE now finishes that navigation once recovery settles. The scenarios still retry twice; if a run is reported as _flaky_ with this symptom after the fix, reopen B2. The failure message names the participant and lists the pages they went through.

## EPIC 3 voting (E3-T17)

Two Playwright projects split the suite by build: `epic2` (`npm run test:playwright`, specs 01–13) needs a build with `VITE_ENABLE_EPIC3_VOTING=false`, because with voting on the deck route hands over to `/vote`; `epic3` (`npm run test:integration:epic3`, specs 14–15) needs it `true`. The staging deployment enables voting, so on staging only `epic3` applies; run the EPIC 2 specs against a local voting-off build.

`14-voting.spec.ts` drives the voting flow (swipe → review → confirm → submitted, second tab and Take Over, leave mid-vote) with the real backend. It needs a frontend built with `VITE_ENABLE_EPIC3_VOTING=true`, which the staging deployment does not have yet, so run it against a local frontend that talks to the staging backend. `vite.config.ts` can proxy `/api` and `/socket.io` to a deployed backend (and sets the staging `Origin`, so CORS does not block `localhost`):

```bash
# terminal 1 – frontend on :5173 with voting enabled, API proxied to staging
DEV_PROXY_TARGET=https://swipeat-be-staging.onrender.com VITE_API_URL=http://localhost:5173 VITE_ENABLE_EPIC3_VOTING=true VITE_USE_MOCK=false npm run dev

# terminal 2
E2E_API_URL=https://swipeat-be-staging.onrender.com npx playwright test playwright/tests/14-voting.spec.ts
```

PowerShell: set the variables with `$env:NAME='value'` first. Each run creates three fresh rooms (they expire on their own).

T17 (AB#105) extends the voting suite with `15-voting-recovery.spec.ts`. Run both
voting specs with `npm run test:integration:epic3 -- --retries=0` after setting the
same URL variables above. It checks keyboard/all-Pass at 375 px (including an
accessibility snapshot and local input-frame samples), real two-tab submission
lock/cleanup, a held POST followed by status-first Retry, and an accepted POST whose
response is dropped followed by status recovery and real idempotency/conflict checks.
An acknowledged criteria Submit followed by a failed recovery read is also covered.
Only the stated browser transport failures are injected; business responses come
from the real BE. See [the T17 guide](../docs/epic3-integration.md) for setup, route
policy, evidence and acceptance that still requires staging/QA.

### Epic 4 Force Finish (T15)

Run against an Epic 4 backend that supports auto-finalization and Force Finish,
with a seeded database. Set `VITE_ENABLE_EPIC3_VOTING=true` and
`VITE_USE_MOCK=false` for the frontend. Run the focused browser scenarios:

```powershell
$env:E2E_EPIC4 = '1'
npx playwright test --project=epic3 --retries=0 playwright/tests/15-voting-force-finish.spec.ts
```

Set `E2E_BASE_URL` and `E2E_API_URL` for nondefault local ports.
The tests cover a Host finishing with two accepted votes and a final ballot
competing with Force Finish. They read the committed result from the API and
check that the Host and a submitted Guest both reach Result.
