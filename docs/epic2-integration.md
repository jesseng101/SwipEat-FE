# Epic 2 real-backend integration (T17, AB#54)

The current reference is BE `docs/api-contract-epic2.md` **v0.5.0**, aligned with
Requirement Specification v1.1 and merged in BE PR #27 (`7dd7fbd`). The recorded local
runtime checks below used BE `0d03ef2` and its implemented v0.4.3 behaviour. The v0.5.0
contract adds planned v1.1 work; merging the document does not implement those changes.
T15 PR #18 was merged into `dev` as `13e0b6f` on 28 October 2026 (Vietnam time).
T17 now incorporates that merged baseline. The squash merge preserves the same T15
source tree; the T17 recovery fix and regression tests are retained.

## Run the real stack in PowerShell

Use Node 24 and Docker Desktop. The examples assume the FE and BE checkouts are sibling
directories, with commands starting at the **SwipEat-FE repository root**. The main setup
uses the BE repository's Compose defaults on port **5432**. If you already use another
port or want a separate local database, apply the optional configuration below first.

In the BE terminal:

```powershell
cd ../SwipEat-BE
docker compose up -d postgres
docker compose exec postgres pg_isready -U swipeat
$env:DATABASE_URL = 'postgresql://swipeat:swipeat@localhost:5432/swipeat'
$env:FRONTEND_URL = 'http://localhost:5173'
$env:PORT = '4000'
$env:GRACE_PERIOD_SECONDS = '60'
npm ci
npm run db:deploy
npm run db:seed
npm run dev
```

The seed supplies 160 fictional places. Keep the deck's Demo data notice; the tags are
test data. `npm run dev` alone does not migrate or seed the database.
In another terminal, verify `Invoke-RestMethod http://localhost:4000/api/v1/health`.

Open a separate terminal at the **SwipEat-FE repository root**:

```powershell
$env:VITE_API_URL = 'http://localhost:4000'
$env:VITE_USE_MOCK = 'false'
npm ci
npm run dev -- --host 127.0.0.1 --port 5173 --strictPort
```

Open **http://localhost:5173**. Use that exact origin to match `FRONTEND_URL`, including
the port and `localhost` spelling. Restart Vite after changing `VITE_*` values.
The PowerShell variables above apply only to their terminal processes.

For manual multi-user checks, use independent browser profiles/private sessions/devices.
Tabs in the same browser session intentionally share a participant identity.
The health endpoint only checks that the API responds; the room flow below exercises
the database, authentication and Socket.IO as well.

### Optional worker limit while the real stack is running

Normal `npm test` uses Vitest's default concurrency; CI does not impose a two-worker cap.
If the FE/BE/browser processes compete for resources on your machine, opt in for that
test terminal only:

```powershell
$env:VITEST_MAX_WORKERS = '2'
npm test
Remove-Item Env:\VITEST_MAX_WORKERS
```

Unset or empty means the default. A supplied value must be a positive integer; invalid
values fail with a clear configuration error. This does not change test timeouts or assertions.

## Repeatable browser smoke check

`npm run test:integration:real` drives an isolated Edge/Chrome browser through its local
DevTools protocol. It requires the running **Vite development server**, real BE and seeded
DB above. It creates its own rooms and independent Host/Guest browser contexts. It checks
that mocks are off and no service worker controls those pages. It uses the FE's real typed
API functions to establish room sessions, then exercises Epic 2 through the UI.

Start a dedicated headless browser in a third PowerShell terminal at the FE root.
The example uses `msedge` as an executable name; `SWIPEAT_BROWSER_PATH` optionally selects
your installed Edge/Chrome executable if that name is unavailable:

```powershell
$smokeExecutable = if ($env:SWIPEAT_BROWSER_PATH) { $env:SWIPEAT_BROWSER_PATH } else { 'msedge' }
$smokeProfile = Join-Path (Get-Location) 'artifacts\epic2-browser-profile'
$smokeBrowser = Start-Process -FilePath $smokeExecutable -ArgumentList '--headless=new','--disable-gpu','--no-first-run','--no-default-browser-check','--remote-debugging-address=127.0.0.1','--remote-debugging-port=9241',('"--user-data-dir=' + $smokeProfile + '"'),'about:blank' -WindowStyle Hidden -PassThru
Invoke-RestMethod http://127.0.0.1:9241/json/version
```

Wait until the version endpoint responds before running:

```powershell
npm run test:integration:real
```

Keep this profile separate from your normal browser. The script closes its own tabs and
contexts; close the dedicated browser after testing with `Stop-Process -Id $smokeBrowser.Id`.

Results are written to ignored `artifacts/epic2-smoke/result.json`; the mobile screenshot
is `artifacts/epic2-smoke/t17-real-deck-375.png`. Session tokens stay in isolated browser
storage and are not saved in these artifacts. The runner closes its own tabs and contexts.
Each invocation replaces the result with `RUNNING`, then `PASSED` or `FAILED`; check its
status, timestamp and command exit code. A failed startup cannot leave an old success result.
Refresh checks wait for a new document and recovered controls before checking saved values.
The created rooms remain in the database selected by `DATABASE_URL` and follow the normal
room lifecycle.

This is a local T17 integration smoke check. Existing `npm run test:e2e` runs Vitest;
the QA Playwright setup, scenarios and reporting remain T20.

### Optional local ports, database and browser location

- **Database port:** when 5432 is occupied, create your own optional `compose.local.yml`
  in the BE checkout with the following override, then run
  `docker compose -f docker-compose.yml -f compose.local.yml up -d postgres` and use that
  port in `DATABASE_URL`. This file is local configuration, not a prerequisite supplied
  by another developer.

  ```yaml
  services:
    postgres:
      ports: !override
        - '55433:5432'
  ```

- **Dedicated database:** optionally create a database once with
  `docker compose exec postgres createdb -U swipeat swipeat_t17`, then select it in
  `DATABASE_URL` before migrate/seed/start. Skip creation if it already exists. For the
  optional port above, the URL is `postgresql://swipeat:swipeat@localhost:55433/swipeat_t17`.
  Existing local databases/volumes are preserved; these instructions do not remove them.
- **Browser executable:** set `SWIPEAT_BROWSER_PATH` to your installation's full path
  before the launcher above. For example, some Windows Edge installations use
  `C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe`; confirm your actual path.
- **FE or CDP port:** set `SWIPEAT_SMOKE_ORIGIN` or `SWIPEAT_CDP_URL` for the smoke terminal.
  Defaults are `http://localhost:5173` and `http://127.0.0.1:9241`. Keep FE's origin equal
  to BE's `FRONTEND_URL`; the runner accepts local HTTP endpoints only.

## Local verification record — 26 October 2026

Real PostgreSQL with three migrations and 160 seeded places; real Express/Socket.IO;
Edge 155 with independent browser contexts at 375 px and 1440 px. No MSW fixtures were
used for these checks. Automated smoke and manually invoked lifecycle verification
are recorded separately below.

Validation on the final recovery fix: `npm run lint`, `npm run build` and
`npm run format:check` passed; `npm test` passed **773 tests in 38 files**.
`npm run test:integration:real` passed **11 scenario groups**. The separate manual
lifecycle verification record contains **5 checks**; these are not in that script or CI.

### Automated smoke — 11 scenario groups

| Check                                            | Observed result                                                                                                    |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------ |
| Host + 2 Guests, Start                           | All three navigate from Lobby to Criteria through real events                                                      |
| Required fields, Save Draft, refresh             | Missing required fields blocked; saved partial draft restored                                                      |
| Submit and completion updates                    | Live public statuses change without refreshing other users                                                         |
| Generate at HCMUT Campus 1; radii 5 / 3 / 10 km  | Same 20-place deck, order and snapshot for all three; effective radius 3 km                                        |
| Refresh finalized deck                           | Same participant and immutable saved deck restored                                                                 |
| No Match at KTX B                                | Constraints remain selected; unchanged retry disabled; manual edit/resubmit enables retry                          |
| Proceed with pending Host and 3 submitted Guests | Confirmation required; Host excluded from round but keeps room role; its deck is null and GET deck returns 403     |
| Late join after generation                       | Joins room, waits in Lobby, receives no private criteria/deck                                                      |
| Transfer Host to a late participant              | New Host opens public Group Status on the first click; private criteria/deck remain inaccessible                   |
| Same-session tabs                                | Saved criteria/version reaches sibling tab; dirty edits kept until Use Saved Version                               |
| Leave to fewer than 3, then Cancel               | Generate blocked; Cancel returns remaining users to Lobby with sessions intact; Start stays disabled below minimum |

The smoke runner inspects **raw** public REST status and actual public Socket.IO event
payloads for criteria fields, before a response schema could strip unknown fields.
No personal criteria are expected in those payloads. Own criteria are allowed only on
the caller's private responses/events. This check does not substitute for the full T16
backend privacy/concurrency suite.

### Manual lifecycle verification — 5 checks outside the smoke runner

These checks were invoked separately against local fixtures with ad hoc CDP tooling
and real server timers. They are a manual verification record, not scenarios implemented
by `npm run test:integration:real` or evidence that the T20 Playwright suite is complete.

| Check                                       | Observed result                                                                                  |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| Tab disconnect/reconnect within real grace  | Host sees Reconnecting; returning Guest keeps identity, submitted criteria and version           |
| Disconnected Guest absent beyond 60 seconds | BE removes participant and recalculates readiness                                                |
| Reuse the expired participant session       | Old session cannot silently recover round membership                                             |
| Room closed while Guests disconnected       | Returning Guest sees Room closed; private round does not reopen                                  |
| Room expiry after deck finalization         | Real expiry job/event replaces all three deck screens with Room expired and clears private state |

The historical run used a dedicated local database on port 55433. For the expiry check,
only the fixture room's `expires_at` in that database was moved into the past; the real
minute-based job emitted the terminal event. The grace check waited beyond 60 seconds
with the other participants connected. These are local browser/server checks, not a
physical Wi-Fi interruption test.

### Integration fixes

- **First Group Status click after Host transfer:** Lobby can display the new Host role
  before its context snapshot finishes recovering. A newly mounted context boundary previously
  routed using the inherited Guest snapshot and sent that Host back to Lobby. The boundary now
  waits for its own recovery scope before routing. Regression cases cover both COLLECTING and
  DECK_READY, including delayed recovery, a failed first recovery followed by Retry, and
  continued denial of private criteria/deck access.
- **Test worker contention:** running the real stack/browser and the default Vitest worker
  count together produced UI/test timeouts on the original machine. The two-worker cap is
  now opt-in through `VITEST_MAX_WORKERS=2`; ordinary runs keep Vitest's defaults. Test
  assertions and timeout values are unchanged.

Review verification on 28 October: both default concurrency and `VITEST_MAX_WORKERS=2`
passed all 773 tests in 38 files. Lint, build and formatting passed; config checks covered
unset/empty values, valid limits and invalid values, and the PowerShell blocks were syntax-checked.

The No Match seed case needs care: at KTX B with radius 1 km, clearing only the shellfish
allergy while keeping VEGAN can still give no match. In the recovery check, the participant
explicitly cleared both optional selections before resubmitting. The application never
removed constraints automatically. See BE `docs/place-seed-scenarios.md` for exact scenarios.

## Deferred contract v0.5.0 work

- **T10/T14:** handle `GENERATION_IN_PROGRESS` as a generating status, without a failure
  alert, and recover through `deck:*` events or `/context/state` (v1.1 VE-15). The reviewer
  requested a separate small fix; it is not implemented by this T17 configuration/docs update.
- **T09 producer, then FE types/schemas/mocks:** add `me.participation`
  (`ROSTER/INCLUDED/EXCLUDED/WAITING`) once the BE recovery response ships it. The current
  BE implementation still omits this planned field. FE parsing is not made to require a
  value that the running BE does not return.
- Keep CDP smoke checks as local T17 evidence; T20 owns the maintained Playwright scenarios.

## Remaining release/QA checks

- [x] Incorporate the approved T15 PR #18 baseline merged into `dev` (`13e0b6f`).
- [ ] Thy reviews/merges T17; verify the combined `dev` baseline and green CI.
- [ ] Vy supplies the current Epic 2 test results/bug list; reproduce and close FE Critical/High defects.
- [ ] Thy supplies staging FE/BE URLs and deployed revisions/seed confirmation; repeat the full flow there.
- [ ] Run with 3–4 real browsers/devices, including a phone and physical network loss/recovery.
- [ ] Finish the agreed WF-06 mobile/desktop manual matrix and QA generation-failure/expiry-mid-generation cases.
- [ ] Release `dev` to `main` through the team's reviewed PR process after QA approval.

Local smoke success does not establish the full T17 release Definition of Done.
Use [the demo script](epic2-demo.md) for the Sprint review sequence.
