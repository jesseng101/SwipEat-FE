# Epic 3 integration and accessibility (T17, AB#105)

## Baseline and scope

This work starts at FE `caa43a6` (including PRs #44–#49) and BE `9360c23`.
The BA baseline is Epic 3 specification v1.2; the current transport reference is
BE `docs/api-contract-epic3.md` **v0.2.5**, not a copied FE contract. v0.2.4 clarifies
that voluntary Leave delivers `session:ended`; timeout/removal uses
`voting:terminated`. v0.2.5 closes the departed-voter tally decision for Epic 4;
it does not change the FE ballot payload.

T09/T12/T13, T10/T11, T14/T15 and BE T05/T06/T07 are merged. Earlier README task
sections describe their original PR boundaries; the pending-merge notes there
are superseded by this guide. PR #49 already supplied three real-backend browser
scenarios; T17 extends that suite rather than replacing it with another runner.

## Run a local real stack

Use Node 24, installed Chrome and PostgreSQL 15. Keep credentials in the BE's local
configuration; do not commit them. After pulling a new schema, generate Prisma
Client as well as migrating: an old generated client can start successfully but
fail voting reads because it has no Ballot delegate.

In a BE terminal:

```powershell
cd D:\QLDAPM\SwipEat-BE
npm ci
npx prisma generate
# Select a disposable local database in DATABASE_URL before migrating/seeding.
npm run db:deploy
npm run db:seed
$env:PORT='4000'
$env:FRONTEND_URL='http://localhost:5173'
npm run dev
```

The ordinary seed loads the place catalog. Do not run `db:seed:fixtures` on shared
staging or someone else's database; the browser suite creates fresh rooms itself.

In an FE terminal:

```powershell
cd D:\QLDAPM\SwipEat-FE
npm ci
$env:VITE_USE_MOCK='false'
$env:VITE_ENABLE_EPIC3_VOTING='true'
$env:VITE_API_URL='http://localhost:4000'
npm run dev
```

In a third terminal:

```powershell
cd D:\QLDAPM\SwipEat-FE
$env:E2E_BASE_URL='http://localhost:5173'
$env:E2E_API_URL='http://localhost:4000'
npm run test:integration:epic3 -- --retries=0
```

Origins must agree exactly, including `localhost` versus `127.0.0.1`. For this
development run we used FE `127.0.0.1:5197`, BE `127.0.0.1:4057` and a separate
Postgres container on `127.0.0.1:5547` with database `swipeat_t17`. No pre-existing
DB, staging data or production environment was modified by the local tests.

## What the browser suite proves

`npm test` is Vitest; it does **not** run Playwright. The dedicated command selects
`14-voting.spec.ts` and `15-voting-recovery.spec.ts` (six scenarios). Installed
Chrome is used locally; the existing CI option uses bundled Chromium.

| Scenario                   | Evidence                                                                                                                                                                                   |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Three participants         | Epic 2 Generate → actual 20-card voting → Review/Super Like → Confirm → Submitted; status-only visibility; draft and Submitted refresh                                                     |
| Same participant, two tabs | Read-only second tab, explicit Take Over, previous editor locked; Submit locks both tabs and clears draft/uncertainty marker                                                               |
| Voluntary Leave            | Leaver's `session:ended` removes voting; remaining users keep voting and receive status                                                                                                    |
| Keyboard and 375 px        | Real Tab/Enter/Escape, all-Pass ballot, modal summary and focus trap/restore, no overflow; captured accessibility tree and local click-to-frame samples (≤200 ms)                          |
| Timeout and retry          | The first POST is held at browser transport and never reaches BE; at 10 s choices lock, refresh retains them, Check Status only GETs, Retry checks Pending then submits equivalent content |
| Lost response and conflict | POST reaches real BE but its acknowledgment is dropped; authoritative recovery locks; equal retry returns 200, differing ballot returns 409 with the same original ballot                  |

All business responses and Socket.IO events come from the real backend. Only the
two explicitly described transport faults are injected at the browser. No fake
acceptance, generated API payload or MSW handler replaces the backend. Public HTTP
status and a real authenticated Socket.IO feed are checked for absence of choices,
Super Like and progress fields. The performance sample is a local smoke measurement,
not a cross-device benchmark or a screen-reader listening test.

Reports/traces/screenshots are kept under `artifacts/`; CI typechecks browser tests
even when it does not have a deployed test backend. A retry is reported as flaky;
the acceptance run uses `--retries=0` rather than treating retry success as clean.

## Integration fixes and route policy

- A T11 Take Over must not restore another draft into `UNCONFIRMED`. That state owns
  a previously confirmed ballot whose server outcome is unknown. The hook now skips
  restoration just as it does during Submitting; changing ownership cannot change
  the ballot that Retry may send. A focused regression covers a conflicting saved
  draft during Take Over.
- Blocking voting errors and eligibility terminal views receive heading focus;
  terminal descriptions are announced as alerts. Expired/closed room components
  already expose an alert. The existing modal and shared live region remain the
  announcement owners for confirmation, choices and status.
- Vite ignores `artifacts` in its file watcher. Playwright writes HTML trace
  resources there while tests run; watching those files caused full page reloads
  in the middle of live voting. Reports must not act like application source.
- Preserve `/room/:code/vote` and its inline Submitted/Waiting view. This keeps one
  route observer and the submitting tab's lease lifecycle through acceptance, so
  other tabs receive the Submitted lock. `/vote/submitted` remains an authenticated
  recovery/deep-link screen using the shared observer; this task does not introduce
  a second redirect/observer transition during an uncertain send. A future route
  consolidation should be reviewed separately and retain these invariants.

## Staging and remaining acceptance

Staging FE: `https://swipeat-staging.vercel.app`.
Staging BE: `https://swipeat-be-staging.onrender.com`.

The existing staging deployment omits the voting opt-in. The staging workflow now
reads repository variable `STAGING_ENABLE_EPIC3_VOTING` (default `false`) into
`VITE_ENABLE_EPIC3_VOTING`. Thy can set it to `true` and deploy `dev` through the
existing staging workflow after review. This PR does not change repository settings,
deploy a build or enable voting in production.

Before that deployment, the real staging BE can be checked using the documented
local FE proxy in `playwright/README.md`. This is a local frontend plus staging
backend test, not proof that the deployed FE is ready.

The final acceptance record must distinguish automated evidence from these checks:

- [ ] Voting enabled on the deployed staging FE; run the full suite there on desktop
      and at 375 px, and record the deployed revision.
- [ ] Listen with NVDA/Narrator/VoiceOver: card/decision announcements, Review moves,
      modal title/summary, Cancel focus and terminal messages. An accessibility snapshot
      and keyboard automation cannot establish that listening result.
- [ ] Vy confirms the current Epic 3 defect list; close/retest Critical/High FE defects.
      No Epic 3 QC report was present in the supplied document folder during this audit.

For controlled room-expiry verification, use only a disposable local DB and a room
created by the test. Open confirmation in the Host's browser while Guests are still
swiping, move that room's `expires_at` into the past, and let the real BE expiry job
run (up to 60 s). Do not refresh or synthesize a socket event: all screens must show
Room expired, close confirmation, clear private draft/marker data and send no ballot.
Do not modify a shared staging room to perform this check.

## Validation record

Local real-backend suite: **6/6 passed, zero retries**. The initial environment run
failed because the locally generated Prisma Client predated the ballot schema;
regenerating it fixed the environment, without changing backend business code.
The controlled local expiry check also passed: all three browsers received the
real expiry-job event without refresh, the open modal closed, private drafts/markers
were cleared and no ballot POST was sent. The 375 px keyboard scenario was rerun
with 20 captured input-frame samples, each within the 200 ms local smoke bound.
Final Vitest run: **1140/1140 tests across 62 files**. Lint, build, Playwright
typechecking and formatting are part of the final PR verification.

The stable-code rerun against the staging BE through the local FE proxy was **not
green: 1 passed, 5 failed, zero retries**. The lost-response/idempotency/conflict
scenario passed. The other cases stalled in Lobby/criteria synchronization,
generation navigation or voting reload. Traces contain unanswered/aborted requests,
one Socket.IO 502, and proxy logs contain TLS disconnection/timeouts. These observations
are consistent with an unstable staging/proxy connection; they do not prove that
all staging behavior is correct. Keep staging acceptance open and repeat on a
stable connection and the deployed, voting-enabled FE before marking T17 Done.

Local evidence is under `artifacts/e3-t17-final.json`, `e3-t17-keyboard.json`,
`e3-t17-terminal/result.json` and `e3-t17-real-run.log`. The unsuccessful staging
run is preserved in `e3-t17-staging-be.json` and the Playwright trace directory.
Unchecked acceptance items above remain open; this document does not claim T17 Done.
