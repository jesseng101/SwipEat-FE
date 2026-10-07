# SwipEat – Frontend

Mobile-first web app for SwipEat, built with Vite + React 18 + TypeScript, Tailwind CSS, React Router, Zustand and the Socket.IO client.

## Requirements

- Node.js 24 LTS and npm

If you have several Node versions installed, switch to 24 with nvm / fnm / Volta (the repo has an `.nvmrc`).

## Run locally

```bash
npm ci
cp .env.example .env        # PowerShell: Copy-Item .env.example .env
npm run dev                 # http://localhost:5173, reloads on save
```

With `VITE_USE_MOCK=true` (the default in `.env.example`) room API calls are answered by mock data in the browser, so **the backend does not need to be running**. Place search calls the public Photon service and requires internet; presets work without that search service. The browser console shows `[MSW] Mocking enabled.` when mocks are on. Set `VITE_USE_MOCK=false` to call the real backend at `VITE_API_URL`.

Home, Create Room, Join Room and Lobby/Leave are implemented:

| Route             | Screen                               |
| ----------------- | ------------------------------------ |
| `/`               | Home – create a room or enter a code |
| `/create`         | Create room                          |
| `/join/:roomCode` | Join room – share links land here    |
| `/room/:roomCode` | Lobby                                |

## Home screen (F3)

The Home screen follows WF-01 using the shared Mango palette and mobile layout.
Create room opens `/create`. The room-code form uppercases input, trims outer
spaces and enables Join only when the shared validation accepts the code.
It checks the room preview before navigating to `/join/:roomCode`; errors appear
under the input. Pending requests disable Join and are cancelled when leaving Home.

To check it locally, enable mocks and open `/` at a 375px viewport. Enter `ab12cd`
(also try pasting with outer spaces) to reach `/join/AB12CD`. Try `FULL00`, `CLOSED`,
`EXPIRE` and `NOTFND` for inline errors; edit the code to clear the error and retry.
An internal space, symbol or incorrect length keeps Join disabled. The destination
Join page checks an existing session or continues with nickname onboarding.

## Create Room screen (F4)

`/create` follows WF-02 with the shared Mango palette. Nickname feedback uses
the shared T3 schema, including normalization and the 2–20 character boundaries.
Select a reference point from Photon suggestions or one of five fixed presets;
typed search text alone cannot create a room. Editing the search clears the previous
selection immediately. Search waits 300 ms after typing, cancels superseded requests,
ignores late results and times out after 10 seconds. Suggestions are buttons that
can be reached with Tab and selected with Enter/Space.

Photon returns GeoJSON coordinates as `[longitude, latitude]`; the client converts
them to `{ lat, lng, label }` and accepts only usable points. See the
[Photon API documentation](https://github.com/komoot/photon/blob/master/docs/api-v1.md).
Preset coordinates were checked through Photon/OpenStreetMap on 7 Oct 2026;
`src/data/preset-places.ts` links each mapped source. They represent the mapped
campus/place, rather than a specific entrance.

Submit creates the room once, saves the participant session and navigates to
`/room/:roomCode`. Fields are disabled during creation, and server validation
details appear under the matching field using safe messages. If session storage
fails after creation, **Continue to room** retries storing that same session
without creating another room. Keep the page open while allowing site storage.
The Lobby destination loads the saved participant's membership through F6.

To check locally with `VITE_USE_MOCK=true`, open `/create` at 375px width:

1. Try a 1-character nickname, 21 characters and an emoji; each shows feedback
   and keeps Create disabled. A valid Vietnamese nickname is accepted.
2. Select any preset, then create. The URL changes to `/room/<code>`; the
   corresponding `swipeat:session:<ROOMCODE>` entry contains the session.
3. Return to `/create`, search for `Bach khoa`, select a suggestion and create.
4. Before creating, edit the selected place text: the selection disappears and
   Create is disabled until another result or preset is chosen.
5. If place search fails or finds nothing, choose a preset to continue.

Automated tests cover nickname boundaries, coordinate parsing, search debounce,
late responses, selection changes, safe field errors, duplicate submissions,
page departure and storage recovery. No room API shapes or socket events change.

### Check F4 with the real backend

Use the BE `dev` branch and follow its README to install dependencies, configure
the local database and apply the existing Prisma migrations. Use a development
database: creating a room writes a room and Host participant to PostgreSQL.
Do not reset an existing database to run these checks.

Start BE in a separate PowerShell terminal:

```powershell
cd D:\QLDAPM\SwipEat-BE
$env:FRONTEND_URL = 'http://localhost:5173'
npm run dev
```

Start FE with mocks disabled in another terminal:

```powershell
cd D:\QLDAPM\SwipEat-FE
$env:VITE_API_URL = 'http://localhost:4000'
$env:VITE_USE_MOCK = 'false'
npm run dev -- --host localhost --port 5173 --strictPort
```

These variables override `.env` for this terminal without editing it. Restart
Vite after changing mock mode. If port 5173 is occupied, stop the other dev
server or use another port and update BE `FRONTEND_URL` to match the exact
browser origin. Use a fresh browser profile when checking real integration;
it avoids existing mock credentials and service workers from earlier sessions.
Sample codes such as `AB12CD` and `FULL00` belong to mocks and are not seeded
automatically in the real database.

1. Open `http://localhost:4000/api/v1/health` and expect `{ "status": "ok" }`.
2. Open `http://localhost:5173/create` at a 375px viewport. Use a valid nickname,
   select a preset and submit. In Network, confirm one `POST /api/v1/rooms`
   returns `201`; the page navigates to `/room/<ROOMCODE>`.
3. In Application > Local Storage, confirm the room's
   `swipeat:session:<ROOMCODE>` entry has only `participantId` and
   `participantToken`. Never paste the token into logs, screenshots or PRs.
4. Inspect PostgreSQL with Adminer: the room has the selected coordinates and
   label, status `ACTIVE`, capacity 10 and a 24-hour lifetime. It has one Host;
   the database stores `session_token_hash`, not the raw token.
5. Repeat with a selected Photon suggestion. Editing the search after selection
   must disable Create until a new place is selected. Verify the selected point
   is persisted, including longitude/latitude in the correct order.
6. Enter the generated code on Home, also in lowercase with outer spaces. The
   real preview endpoint should allow navigation to `/join/<ROOMCODE>`.

Successful creation and navigation check F4's create flow. F6 displays Host
membership when the Lobby REST endpoint is available; with BE commit `5323248`,
the destination instead shows safe retry feedback because that endpoint is absent.
Lobby/Leave integration awaits BE H2/H5; real-time updates belong to F7.

Real integration was checked on 7 Oct 2026 against BE `dev` commit `5323248`
using an isolated PostgreSQL database and a 375px browser with mocks disabled.
Preset and Photon creation, persisted Host/reference point/24-hour expiry,
token-hash matching, real validation-field feedback, duplicate-submit prevention,
network retry, session-storage recovery without a second POST, and Home preview
success/not-found checks passed. No FE API adaptation was needed.

Known shared T3 validation issue: the documented FE/BE nickname regex still
accepts keycap emoji such as `1\uFE0F\u20E3` (`1️⃣`). The real create endpoint
returned `201` for this case, although BR-02 requires emoji rejection. The shared
schemas, their tests and the documented regex need a coordinated T3 correction;
this check does not establish complete emoji rejection or the sprint's Definition
of Done. PR approval, CI, merge into `dev` and QA verification remain required.

## Join Room and error screens (F5)

`/join/:roomCode` follows WF-03/WF-05. Codes are normalized by the shared schema;
bad share-link codes show safe feedback without calling the API. A stored session
is checked with `getLobby()` before any preview request: a valid participant goes
straight to Lobby, even in a full room. `INVALID_SESSION` or `NOT_A_PARTICIPANT`
clears the unusable room credential and continues with a preview. Temporary lookup
failures keep the session and show a retry action instead of creating membership.

New participants see the place label and current capacity, then enter a nickname.
Validation uses the shared T3 schema; the BE rechecks nickname uniqueness, capacity
and room status at submission. A taken nickname stays in the field for correction.
Room not found, closed, expired or full switches to a message screen with **Back
to Home**. Closed and expired rooms never redirect automatically.

Submitting checks storage again in case another tab has joined. When Web Locks
is available, session lookup, joining and storage run under a lock per room so
simultaneous tabs share one participant. Without Web Locks, each page still blocks
duplicate submissions and rechecks stored membership; simultaneous first joins
across tabs cannot be serialized. Browser profiles/devices without the shared
session are independent participants.

A successful join saves the session and navigates to `/room/:roomCode`. If storage
fails, **Continue to room** retries saving the returned session without another
join. Leaving the page or changing the room cancels pending work and ignores late
results. F6 renders the participant list; real-time updates belong to F7.
Room API shapes and socket events are unchanged.

To check with mocks at 375px width (reset demo rooms first if needed):

1. Open `/join/ab12cd` without a stored session. Expect `AB12CD`, the place label
   and `1/10 people`; Join stays disabled until the nickname is valid.
2. Submit `Thy` (or `tHy`). Expect a nickname-taken message while the input stays.
   Use a different valid nickname to enter Lobby.
3. Open `/join/AB12CD` again in the same browser. Expect Lobby directly, with no
   second participant. A separate browser profile starts nickname onboarding.
4. Open `/join/NOTFND`, `/join/CLOSED`, `/join/EXPIRE` and `/join/FULL00` to check
   the four error screens and their Home actions. The expired screen stays visible.
5. On `/join/FIVE00`, `Vy` is already held by a participant in grace period.
6. With no stored session for `AB12CD`, open its Join page in two tabs before
   submitting. In a browser with Web Locks, submitting both shares one new session.

Automated tests cover onboarding, session restoration, full-room reentry, safe
errors, nickname boundaries, changing availability, duplicate submissions, late
responses, React StrictMode, storage recovery and simultaneous tab submissions.

### Check F5 with the real backend

Use the BE/FE setup in **Check F4 with the real backend**, with
`VITE_USE_MOCK=false` and matching FE browser origin / BE `FRONTEND_URL`.
Create a real room first; the demo room codes are available only with mocks.

1. Create a room in browser profile A. Copy its room code from the URL after
   creation. Open `/join/<ROOMCODE>` in a separate browser profile B or private
   window, which does not share the Host's saved session.
2. Expect the selected place and `1/10 people`. A valid nickname enables Join;
   invalid input keeps it disabled. Try the Host's nickname with different case
   or outer spaces: the real API returns `NICKNAME_TAKEN`, the input stays
   editable and displays safe feedback.
3. Correct the nickname and join. Verify one `POST /api/v1/rooms/<ROOMCODE>/participants`
   returns `201`, the Guest session is saved and the URL becomes `/room/<ROOMCODE>`.
   In PostgreSQL, confirm one Host and one Guest with the normalized display name
   and a hashed token. Do not include participant tokens in logs or screenshots.
4. A new browser profile opening the same link starts onboarding for a new person.
   On BE versions that provide `GET /api/v1/rooms/<ROOMCODE>/lobby`, reopening in
   profile B should restore the saved Guest without another Join request.

Real Preview/Join integration was checked on 7 Oct 2026 against BE `dev` commit
`5323248` using an isolated PostgreSQL database and a 375px browser with mocks
disabled. Checks passed for code normalization, nickname collisions, BE validation
details, persisted Guest identity/token hash, duplicate submissions, network retry
and session-storage recovery without another Join. Not-found, closed, expired and
full preview screens passed, including capacity held by grace-period participants.
Closing, expiring or filling a room after its preview was loaded also prevented
the final Join and showed the matching error screen.

At that BE commit, `GET /rooms/:roomCode/lobby` is not implemented and returns
`404 NOT_FOUND`. Existing-session restoration therefore remains pending real BE
integration; the FE retains the saved credential and displays a safe retry screen
without creating another participant. This also prevents a second Join from a tab
that finds another tab's saved session. Restoration, invalid-session cleanup and
simultaneous-tab entry remain covered with mocks until the Lobby endpoint lands.
The concurrent-tab test waits for both rendered Lobby screens as well as checking
one Join request and one Guest, since router state may precede the React render.

The shared T3 keycap-emoji issue described in F4 still applies to Guest nicknames.
Complete F5 verification requires that coordinated correction, the real Lobby
endpoint, PR approval/green CI, merge into `dev` and QA's related test run.

## Lobby and Leave (F6)

`/room/:roomCode` loads `getLobby()` using the saved session and replaces the
Zustand lobby snapshot. Missing/invalid sessions return to Join; a credential
replaced by another tab is preserved. Closed/expired rooms show the reason and
**Back to Home**, without automatic redirection. Other failures preserve the
session and offer **Try again**. Changing rooms cancels pending requests and
clears the previous room's store.

The screen displays the room code, invite-link action, selected place, capacity,
Host badge and **(you)** indicator. Members in grace period remain counted and
appear greyed out with **Reconnecting…**. Copy buttons report success after the
clipboard write succeeds; unsupported/blocked clipboard access offers a value
to select and copy manually.

Leave uses a native modal dialog with Cancel initially focused, keyboard focus
contained inside, Escape to cancel and focus returned to the trigger. Guests
confirm leaving. Hosts explicitly choose another **CONNECTED** participant;
members in grace period are excluded. When no other participant is connected,
Hosts see **Leaving will close the room for everyone** before confirming.

Only one Leave request can run at a time. Success (including `INVALID_SESSION`)
clears the departed session/store and returns Home. Recoverable errors preserve
membership. A rejected Host choice reloads the participant list and requires a
fresh explicit choice; failed reloads block Leave until **Refresh participants**
succeeds. Server error text is never displayed.

Check with `VITE_USE_MOCK=true` at a 375px viewport:

1. Create a room using a preset. Expect one participant with Host and (you),
   the selected place and a working invite-link copy action.
2. Use the fixture-session example below for `FIVE00`. Expect 5/10 people,
   including Vy marked **Reconnecting…**. Open Leave: only An, Bảo and Huy
   are eligible successors, and confirmation stays disabled until selection.
3. Cancel or press Escape: membership and the stored session remain. Select
   An and confirm: return Home. Open `/join/FIVE00` with another nickname to
   verify An now has the Host badge and the old Host nickname is available.
4. As a Guest, confirm Leave and check that rejoining can reuse the nickname.
5. As Host of a newly created room, confirm the close warning. Opening its old
   link then shows **Room closed**.
6. For the ten-person fixture, store the `FULL00` Host credential with participant
   id `00000000-0000-4000-8000-000000000201` and token `mock-token-FULL00-1`.
   Open `/room/FULL00`; the list shows 10/10 and remains usable without overflow.

Automated tests cover 1/5/10 people, session replacement, error/retry behavior,
copy fallback, Guest Leave, Host transfer/closure, changing successor eligibility,
failed refresh, duplicate requests, late responses and StrictMode. F4/F5 tests
stub their Lobby destination to check onboarding independently; F6 tests use the
actual protected Lobby route and mock API.

Checked in headless Edge on 7 Oct 2026 with mocks: 1/5/10-person lists at 375px,
native clipboard write/read, modal keyboard navigation and Escape, successor
rejection/reselection, Host transfer, Guest Leave and Host closure. A 255-character
place label did not overflow, and the desktop column remained centered at 480px.

BE `dev` commit `5323248` does not provide Lobby or Leave REST endpoints. F6
therefore awaits real integration with H2/H5. Socket broadcasts, automatic tab
exit, disconnect/reconnect timers and live membership updates are F7 work; mock
pages currently load a snapshot. This step links to **AB#26** and still requires
PR review, green CI, merge into `dev` and QA verification.

## Epic 1 mock API (F2)

With `VITE_USE_MOCK=true`, MSW serves create, preview, join, lobby and leave REST
requests. Responses follow the Epic 1 DTOs; nickname and request validation use
the same T3 schemas as the BE. Preview uses `GET /api/v1/rooms/:roomCode` and
invite links use `/join/:roomCode`, following the task breakdown, BA decisions
and the agreed API contract v0.2.

| Room code | Scenario                                            | Fixture host token    |
| --------- | --------------------------------------------------- | --------------------- |
| `AB12CD`  | Active, 1 participant                               | `mock-token-AB12CD-1` |
| `FIVE00`  | Active, 5 participants; Vy is in grace period       | `mock-token-FIVE00-1` |
| `FULL00`  | Full, 10 participants including one in grace period | `mock-token-FULL00-1` |
| `CLOSED`  | Closed; preview/join return `ROOM_CLOSED`           | —                     |
| `EXPIRE`  | Expired; preview/join/lobby return `ROOM_EXPIRED`   | `mock-token-EXPIRE-1` |
| `NOTFND`  | Not found                                           | —                     |

Fixture participant tokens follow `mock-token-<ROOMCODE>-<position>` (starting at
1). These tokens are only for local mocks. To view the five-person Lobby,
save the fixture session in the browser console and open `/room/FIVE00`:

```js
localStorage.setItem(
  'swipeat:session:FIVE00',
  JSON.stringify({
    participantId: '00000000-0000-4000-8000-000000000101',
    participantToken: 'mock-token-FIVE00-1',
  }),
);
```

Creating or joining returns a new mock token. Subsequent lobby and leave requests
must use that token. Guest Leave releases the nickname and slot. Host Leave
requires a connected successor when one exists; otherwise it closes the room.
Lobby reads always return `lastEvent.type = 'SNAPSHOT'`.

Force any BE error code on a handled room endpoint using the development-only
`x-swipeat-mock-error` header. For example, in the browser console while mocks are on:

```js
await fetch('http://localhost:4000/api/v1/rooms', {
  method: 'POST',
  headers: {
    'Content-Type': 'application/json',
    'x-swipeat-mock-error': 'ROOM_CODE_UNAVAILABLE',
  },
  body: JSON.stringify({
    nickname: 'Bảo',
    referencePoint: { lat: 10.7725, lng: 106.658, label: 'HCMUT' },
  }),
}).then((response) => response.json());
```

Supported codes: `VALIDATION_ERROR`, `INVALID_ROOM_CODE`, `INVALID_SESSION`,
`NOT_A_PARTICIPANT`, `NOT_FOUND`, `ROOM_NOT_FOUND`, `ROOM_FULL`, `NICKNAME_TAKEN`,
`ROOM_CLOSED`, `ROOM_EXPIRED`, `NEW_HOST_REQUIRED`, `INVALID_NEW_HOST`,
`RATE_LIMITED`, `INTERNAL_ERROR`, `ROOM_CODE_UNAVAILABLE`. Unknown header values
are ignored. Alternatively, tests can use `server.use(...)` to override one response.
The API client does not send this header in normal application requests.

Mock REST state is saved under `swipeat:mock:rooms:v1`. Reloads preserve sessions,
membership, host transfers and Leave. On the first request after reopening the
page, expired active sample fixtures get a fresh 24-hour deadline without resetting
their members. This demo-only renewal keeps `AB12CD`, `FIVE00` and `FULL00` usable
on later days; rooms created through the API keep their original 24-hour expiry.
Closed rooms stay closed and `EXPIRE` stays expired. During an open page, expiry
still works normally; it is not renewed on every request.

Web Locks serialize mock mutations across tabs; without them, serialization is
per tab. Blocked storage falls back to memory. Cross-device events and grace timers
require real BE/F7 integration.

To reset the mock rooms, remove their key and reload. Created/joined sessions
become invalid; default fixture rooms and tokens are restored:

```js
localStorage.removeItem('swipeat:mock:rooms:v1');
location.reload();
```

The room API checks response types, required fields, enums, UUIDs and timestamps
with Zod. Invalid DTO structure produces `INVALID_RESPONSE`; nickname, capacity
and consistency rules remain the BE's responsibility. This also applies with
`VITE_USE_MOCK=false` and does not change the request/response contract.
Room API helpers normalize and check the room code before building its URL;
invalid codes reject with `INVALID_ROOM_CODE` without sending a request. The BE
still validates incoming requests and remains authoritative for room availability,
capacity and nickname uniqueness. Stored sessions require a UUID participant id
and a nonempty token using the BE base64url alphabet; corrupt sessions are
discarded. The API client also rejects unusable tokens with `INVALID_SESSION`
before building the Authorization header.

## Environment variables

| Name            | Local value             | Notes                                                                    |
| --------------- | ----------------------- | ------------------------------------------------------------------------ |
| `VITE_API_URL`  | `http://localhost:4000` | Backend base URL, used for REST and Socket.IO. A trailing `/` is ignored |
| `VITE_USE_MOCK` | `true`                  | `true` = mock API in the browser (MSW); `false` or unset = real backend  |

Variables are read and validated once at start-up; an invalid value stops the app with an `Invalid environment variables` error. `VITE_*` values end up in the built JavaScript, so never put secrets in them. Never commit `.env`.

## Scripts

| Script               | What it does                                  |
| -------------------- | --------------------------------------------- |
| `npm run dev`        | Dev server with hot reload on port 5173       |
| `npm run build`      | Type-check, then build to `dist/`             |
| `npm run preview`    | Serve the production build locally            |
| `npm run lint`       | ESLint                                        |
| `npm run format`     | Format everything with Prettier               |
| `npm run typecheck`  | Type-check without building                   |
| `npm test`           | Run all tests once (Vitest + Testing Library) |
| `npm run test:watch` | Tests in watch mode                           |

Before opening a PR run `npm run lint && npm run build && npm test` – CI runs the same steps (install → lint → build → test) on every PR into `dev` and `main`.

## Project layout

```
src/
  main.tsx        Entry: starts mocks (if enabled), then renders the router
  routes.tsx      All routes, wrapped in the mobile layout
  config/         Environment validation
  components/     Shared UI (AppLayout = centered 480px mobile column)
  pages/          One component per route
  api/            REST client and types from the API contract
  data/           Fixed reference places with mapped coordinate sources
  mocks/          Mock API handlers (browser worker + test server share them)
  stores/         Zustand stores
  lib/            Validation, session storage, socket client, error messages
  test/           Test setup
public/
  mockServiceWorker.js   Generated by MSW – do not edit
```

Tests sit next to the code they cover as `*.test.ts(x)`.

## Conventions

- **Mobile first:** design every screen for a 375px-wide phone; on larger screens the app stays a centered column of at most 480px.
- **API:** request/response shapes, error codes and socket events follow the API contract agreed with the backend. Switch on the error `code`, never on `message`, and never show raw server text to users.
- **Mocks:** a mock handler must return exactly what the real endpoint returns (same fields, same error codes), so switching `VITE_USE_MOCK` off changes nothing in the UI. Tests use the same handlers; a request with no handler fails the test.
- **Validation:** client-side checks are for instant feedback only and use the same rules as the backend; the backend stays the authority.
- **Styling:** Tailwind utility classes with the "Mango" palette defined in `src/index.css` (font: Be Vietnam Pro).
  - Brand yellow `brand-50` … `brand-800`; main buttons are `bg-brand-500 text-on-brand` (dark text – never white on yellow), pressed `bg-brand-600`, soft backgrounds `bg-brand-100`.
  - Brand-coloured text or links on white use `text-brand-800` (lighter shades fail contrast).
  - Neutrals: `bg-app` (page), `bg-surface` (cards), `bg-field` (inputs), `border-line`, `text-ink`, `text-muted`.
  - Secondary accent (e.g. the "You" tag): `accent-50/100/600/700`. States: `danger-50/600`, `warn-50/700`, `ok-600`.

## Git workflow

```bash
git switch dev
git pull --ff-only
git switch -c feature/epic1-<short-name>
```

- Commit messages follow Conventional Commits with the Azure Boards id: `feat(lobby): participant list AB#123`.
- Open a PR into `dev`. It needs green CI and 1 approval. Keep PRs small (one or two steps).
- `dev` is merged into `main` and tagged at the end of each sprint.

## Troubleshooting

- **Blank page or `Invalid environment variables`** – `.env` has a wrong value; copy `.env.example` again.
- **No `[MSW] Mocking enabled.` in the console** – check `VITE_USE_MOCK=true`, restart `npm run dev`, then hard-reload. Some embedded or private browser windows block service workers; the app then falls back to the real API and logs a warning.
- **Port 5173 already in use** – stop the other process, or run `npm run dev -- --port 5174` and set the backend's `FRONTEND_URL` to match.
- **CORS error when calling the backend** – the backend's `FRONTEND_URL` must be exactly `http://localhost:5173` (or the port you use).
