# Epic 2 real-backend integration (T17, AB#54)

The local integration baseline is FE T15 `930f7ca` plus the T17 recovery fix/tooling, and BE
`dev` at `0d03ef2`. The source of truth is BE `docs/api-contract-epic2.md` v0.4.3
(v0.4.3 adds implementation notes without changing the v0.4.2 payloads).
T15 PR #18 was merged into `dev` as `13e0b6f` on 28 October 2026 (Vietnam time).
T17 now incorporates that merged baseline. The squash merge preserves the same T15
source tree; the T17 recovery fix and regression tests are retained.

## Run the real stack in PowerShell

Use Node 24 and Docker Desktop. The example uses the existing local PostgreSQL mapping
`55433:5432` and a separate database named `swipeat_t17`. This keeps the original
`swipeat` demo database intact. None of these commands deletes a database or volume.

From the workspace, start PostgreSQL using the existing demo override:

```powershell
cd D:\QLDAPM\SwipEat-BE
docker compose -f docker-compose.yml -f ..\swipeat-demo.compose.yml up -d postgres
docker exec swipeat-postgres pg_isready -U swipeat
```

For a fresh workspace without the override, create `D:\QLDAPM\swipeat-demo.compose.yml`
with this content before running Compose:

```yaml
services:
  postgres:
    ports: !override
      - '55433:5432'
```

Create the test database **once**; skip `createdb` if it already exists:

```powershell
docker exec swipeat-postgres psql -U swipeat -d postgres -tAc "SELECT datname FROM pg_database WHERE datname = 'swipeat_t17'"
# Only when the query above returns no row:
docker exec swipeat-postgres createdb -U swipeat swipeat_t17
```

In the BE terminal:

```powershell
$env:DATABASE_URL = 'postgresql://swipeat:swipeat@127.0.0.1:55433/swipeat_t17'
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

In a separate FE terminal:

```powershell
cd D:\QLDAPM\SwipEat-FE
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

## Repeatable browser smoke check

`npm run test:integration:real` drives an isolated Edge/Chrome browser through its local
DevTools protocol. It requires the running **Vite development server**, real BE and seeded
DB above. It creates its own rooms and independent Host/Guest browser contexts. It checks
that mocks are off and no service worker controls those pages. It uses the FE's real typed
API functions to establish room sessions, then exercises Epic 2 through the UI.

Start a dedicated headless Edge in a third PowerShell terminal, from `SwipEat-FE`:

```powershell
$smokeProfile = Join-Path (Get-Location) 'artifacts\epic2-edge-profile'
$smokeBrowser = Start-Process -FilePath 'C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe' -ArgumentList '--headless=new','--disable-gpu','--no-first-run','--no-default-browser-check','--remote-debugging-address=127.0.0.1','--remote-debugging-port=9241',('"--user-data-dir=' + $smokeProfile + '"'),'about:blank' -WindowStyle Hidden -PassThru
Invoke-RestMethod http://127.0.0.1:9241/json/version
npm run test:integration:real
```

Adjust the executable path for your Edge/Chrome installation. For another local port,
set `SWIPEAT_SMOKE_ORIGIN` or `SWIPEAT_CDP_URL` in this terminal. The default values are
`http://localhost:5173` and `http://127.0.0.1:9241`. The runner accepts local HTTP endpoints
only. Keep the dedicated profile separate from your normal browser.

Results are written to ignored `artifacts/epic2-smoke/result.json`; the mobile screenshot
is `artifacts/epic2-smoke/t17-real-deck-375.png`. Session tokens stay in isolated browser
storage and are not saved in these artifacts. The runner closes its own tabs and contexts.
Each invocation replaces the result with `RUNNING`, then `PASSED` or `FAILED`; check its
status, timestamp and command exit code. A failed startup cannot leave an old success result.
Refresh checks wait for a new document and recovered controls before checking saved values.
The created rooms remain in the test DB and follow the normal room lifecycle. On Windows,
close the dedicated browser after testing with `Stop-Process -Id $smokeBrowser.Id`.

This is a local T17 integration smoke check. Existing `npm run test:e2e` runs Vitest;
the QA Playwright setup, scenarios and reporting remain T20.

## Local verification record — 26 October 2026

Real PostgreSQL with three migrations and 160 seeded places; real Express/Socket.IO;
Edge 155 with independent browser contexts at 375 px and 1440 px. No MSW fixtures were
used for these checks. The script covers the first eleven rows; lifecycle checks were
also exercised separately against the same real stack.

Validation on the final recovery fix: `npm run lint`, `npm run build` and
`npm run format:check` passed; `npm test` passed **773 tests in 38 files**.
`npm run test:integration:real` passed **11 scenario groups**. The separate real
lifecycle run passed **5 checks**, including actual grace expiry and the room-expiry job.

| Check                                                 | Observed result                                                                                                    |
| ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| Host + 2 Guests, Start                                | All three navigate from Lobby to Criteria through real events                                                      |
| Required fields, Save Draft, refresh                  | Missing required fields blocked; saved partial draft restored                                                      |
| Submit and completion updates                         | Live public statuses change without refreshing other users                                                         |
| Generate at HCMUT Campus 1; radii 5 / 3 / 10 km       | Same 20-place deck, order and snapshot for all three; effective radius 3 km                                        |
| Refresh finalized deck                                | Same participant and immutable saved deck restored                                                                 |
| No Match at KTX B                                     | Constraints remain selected; unchanged retry disabled; manual edit/resubmit enables retry                          |
| Proceed with pending Host and 3 submitted Guests      | Confirmation required; Host excluded from round but keeps room role; its deck is null and GET deck returns 403     |
| Late join after generation                            | Joins room, waits in Lobby, receives no private criteria/deck                                                      |
| Transfer Host to a late participant                   | New Host opens public Group Status on the first click; private criteria/deck remain inaccessible                   |
| Same-session tabs                                     | Saved criteria/version reaches sibling tab; dirty edits kept until Use Saved Version                               |
| Leave to fewer than 3, then Cancel                    | Generate blocked; Cancel returns remaining users to Lobby with sessions intact; Start stays disabled below minimum |
| Tab disconnect/reconnect within real grace            | Host sees Reconnecting; returning Guest keeps identity, submitted criteria and version                             |
| Disconnected Guest absent beyond real 60-second grace | BE removes participant; readiness recalculates; old session cannot recover membership                              |
| Room closed while Guests disconnected                 | Returning Guest sees Room closed; private round does not reopen                                                    |
| Room expiry after deck finalization                   | Real expiry job/event replaces the deck with Room expired and clears private state                                 |

The smoke runner inspects **raw** public REST status and actual public Socket.IO event
payloads for criteria fields, before a response schema could strip unknown fields.
No personal criteria are expected in those payloads. Own criteria are allowed only on
the caller's private responses/events. This check does not substitute for the full T16
backend privacy/concurrency suite.

### Integration fixes

- **First Group Status click after Host transfer:** Lobby can display the new Host role
  before its context snapshot finishes recovering. A newly mounted context boundary previously
  routed using the inherited Guest snapshot and sent that Host back to Lobby. The boundary now
  waits for its own recovery scope before routing. Regression cases cover both COLLECTING and
  DECK_READY, including delayed recovery, a failed first recovery followed by Retry, and
  continued denial of private criteria/deck access.
- **Test worker contention:** running the real stack/browser and the default Vitest worker
  count together produced UI/test timeouts. Vitest now uses at most two workers. Assertions
  and timeout values are unchanged; the complete suite is rerun on this setting.

For the expiry check, only the runner-created room's `expires_at` in `swipeat_t17` was
moved into the past; the real minute-based job emitted the terminal event. The real
grace check waited beyond 60 seconds with the other participants still connected.
These are local browser/server lifecycle checks, not a physical Wi-Fi interruption test.

The No Match seed case needs care: at KTX B with radius 1 km, clearing only the shellfish
allergy while keeping VEGAN can still give no match. In the recovery check, the participant
explicitly cleared both optional selections before resubmitting. The application never
removed constraints automatically. See BE `docs/place-seed-scenarios.md` for exact scenarios.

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
