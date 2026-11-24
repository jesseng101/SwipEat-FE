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

Home, Create Room, Join Room, Lobby/Leave and the real-backend socket client are implemented:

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
membership through Lobby REST. That endpoint was absent in BE commit `5323248`,
used for the original F4 verification, and is available in current BE `dev`
commit `ad3a86f`. F7 connects the Lobby to real-time membership events.

Real integration was checked on 7 Oct 2026 against BE `dev` commit `5323248`
using an isolated PostgreSQL database and a 375px browser with mocks disabled.
Preset and Photon creation, persisted Host/reference point/24-hour expiry,
token-hash matching, real validation-field feedback, duplicate-submit prevention,
network retry, session-storage recovery without a second POST, and Home preview
success/not-found checks passed. No FE API adaptation was needed.

The original T3 nickname regex accepted keycap emoji such as `1\uFE0F\u20E3`
(`1️⃣`). Thy corrected both FE and BE with a forbidden-pattern check for enclosing
marks and variation selectors; BE `ad3a86f` and current FE `dev` include that fix
and regression tests. PR approval, CI, merge into `dev` and QA verification remain
required for subsequent changes.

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

At that historical BE commit, `GET /rooms/:roomCode/lobby` returned `404 NOT_FOUND`.
The FE retained saved credentials and offered retry without creating a duplicate.
Current BE `ad3a86f` provides that endpoint, so saved-session restoration can now
be checked with the real API. Temporary lookup failures still preserve credentials.
The concurrent-tab test waits for both rendered Lobby screens as well as checking
one Join request and one Guest, since router state may precede the React render.

The T3 correction described in F4 also applies to Guest nicknames. Complete F5
verification includes real-session restoration and QA's related test run.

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

Current BE `ad3a86f` provides Lobby/Leave REST and the events used by F7. With
mocks enabled, pages load REST snapshots; the real socket is intentionally disabled
because mock credentials are not valid on the BE. This step links to **AB#26**.

## Realtime Lobby (F7)

Use `VITE_USE_MOCK=false` with the real BE. `connectLobby()` creates an isolated
Socket.IO connection with the saved token in handshake auth. Listeners are attached
before connecting. Leaving the Lobby removes listeners, cancels pending retries
and disconnects the socket, including during React StrictMode cleanup.

`lobby:state` replaces the complete store and shows a five-second membership toast.
Initial/resync snapshots show no event toast. Other-room payloads are ignored;
malformed data never replaces the current Lobby. A late sync acknowledgement or
REST fallback cannot overwrite a newer broadcast. Returning to a visible tab
requests a fresh snapshot.

The page shows **Reconnecting…** after a connection loss or a failed connection
attempt, not while the first connection is being set up. Socket.IO retries transport
failures itself; middleware/server disconnects that do not retry automatically are
retried after two seconds unless the session or room has ended. On connection,
the client requests `lobby:sync` with a five-second acknowledgement deadline.
Error/malformed/timeout acknowledgements preserve the store and use Lobby REST
as a fallback; a terminal error code ends the Lobby without the fallback. A notice
is shown only if the fallback also fails (a `404 NOT_FOUND` from a BE without the
Lobby endpoint reports the original sync failure). All notices use local error messages, never raw server text.

`INVALID_SESSION` clears the old credential and returns to Join. `session:ended`
clears the session/store and goes Home. A session removed in another tab also
goes Home while this tab is offline; replacement credentials are preserved.
`room:closed` and `room:expired` show their reason and **Back to Home**, with no
automatic redirect. A local timer also expires the screen at `room.expiresAt`,
and checks again when a background tab becomes visible. Terminal screens cannot
be overwritten by late socket responses.

To check real integration, use the BE/FE setup in **Check F4 with the real backend**.
Both repositories need current `dev`; apply BE migrations before starting. Use
the exact browser origin in `FRONTEND_URL` and a development database.

1. In browser profile A, create a room. In a separate profile/device B, join by
   its link. Both Lobbies should update without refresh; no mock codes are seeded
   in the real database.
2. Open a second room in another profile and check that first-room events do not
   change it. Open two tabs with the same session: there is one participant;
   closing one tab leaves membership connected.
3. Confirm Guest Leave: the list updates everywhere, the nickname becomes free,
   and every tab sharing that Guest session goes Home.
4. Confirm Host Leave with a chosen connected successor. Check the Host badge
   updates everywhere; the old Host's tabs go Home. Host Leave alone closes the room.
5. Turn off network on one device for 20 seconds, then restore it: the same
   participant returns. A Host retains the role. Detection time is separate from
   the BE's 60-second grace timer.
6. Keep network off until more than 60 seconds after the server detects disconnect.
   A Guest is removed. A Host transfers to the earliest-joined connected participant
   or closes the room if none exists. Returning after timeout starts Join again;
   the former Host rejoins as a new Guest.
7. Set a test room's `expires_at` into the past using Adminer. Connected Lobbies
   should receive **Room expired** within the job's one-minute interval, retain
   the reason on screen and offer **Back to Home**. Reconnecting receives expiry
   feedback too.

Real integration passed on 7 Oct 2026 against BE `ad3a86f`, with mocks disabled,
isolated PostgreSQL, and five independent headless Edge browser contexts at 375px.
Checks covered create/join broadcasts, room isolation, shared-session tabs,
Guest Leave, chosen Host transfer, reconnect after 20 real seconds, timeout after
70 real seconds, automatic Host transfer/closure, rejoining as Guest, closed/expired
room reconnect, and server expiry with its reason retained on screen. The browser
harness disabled background throttling to keep the online observer active.
These checks simulate browser profiles; QA still needs to verify two physical
phones and their actual network loss/recovery. The Vitest suite also covers the
local expiry timer, late responses, error acknowledgements and socket cleanup.

A further F7 audit added regression coverage for Leave arriving before the storage
event, Leave while another tab's initial Lobby request is pending, and closure
coinciding with the local expiry check. Session removal goes Home, pending work
is cancelled, and a closed-room reason is preserved. Replacement credentials
continue to be kept for the next Join lookup.

The pre-PR audit also covers live changes while the Leave dialog is open: if all
successors disconnect, the Host sees the close-room warning; if someone reconnects,
the dialog requires choosing a connected successor again before confirming.

F7 and the related F6 integration use **AB#26**. Completing the sprint still
requires PR approval, green CI, merge into `dev` and QA's regression on that build.

### Check on a phone over local Wi-Fi

Keep the laptop and phones on the same Wi-Fi. Run `ipconfig` on the laptop and
find the Wi-Fi adapter's IPv4 address. Replace `<LAPTOP_IP>` below with that address;
the examples are placeholders. Use the real BE and the existing development
database setup; keep `DATABASE_URL` in the BE's local `.env`.

In one PowerShell terminal:

```powershell
cd D:\QLDAPM\SwipEat-BE
$env:FRONTEND_URL = 'http://<LAPTOP_IP>:5173'
npm run dev
```

In a second terminal:

```powershell
cd D:\QLDAPM\SwipEat-FE
$env:VITE_API_URL = 'http://<LAPTOP_IP>:4000'
$env:VITE_USE_MOCK = 'false'
npm run dev -- --host 0.0.0.0
```

Open `http://<LAPTOP_IP>:5173` on the laptop and phones. Use that same origin on
all devices so it matches BE CORS and generated invite links. `localhost` on a
phone refers to the phone itself. If Windows prompts for Node network access,
allow the private network; keep the laptop awake while testing.

Follow the seven real-integration checks above. To test disconnect, disable both
Wi-Fi and mobile data on the affected phone while leaving the other device online.
Start counting the 60-second grace period when the online Lobby marks that person
as reconnecting, rather than when Wi-Fi was switched off. Also try backgrounding
the browser and returning; the displayed membership should resync.

LAN HTTP allows the basic flows, but automatic clipboard writing and Web Locks
require a secure context ([MDN](https://developer.mozilla.org/en-US/docs/Web/Security/Defenses/Secure_Contexts/features_restricted_to_secure_contexts)).
On HTTP, use the displayed copy fallback to select/copy the invite manually.
Use HTTPS when validating automatic clipboard copy and simultaneous first joins
from two tabs. After changing the API URL or mock setting, restart Vite.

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
require the real BE with mocks disabled.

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

## Staging deploy

| Environment | Branch | Frontend (Vercel)                                                  | Backend (Render)                          |
| ----------- | ------ | ------------------------------------------------------------------ | ----------------------------------------- |
| Production  | `main` | project `swipeat` – Git integration                                | `https://swipeat-be.onrender.com`         |
| Staging     | `dev`  | project `swipeat-staging` – `.github/workflows/deploy-staging.yml` | `https://swipeat-be-staging.onrender.com` |

Every push to `dev` (and **Run workflow** on the Actions tab) runs lint and tests, builds with `VITE_API_URL` = the staging backend and `VITE_USE_MOCK=false`, checks the bundle really targets that URL, and deploys to the production domain of the `swipeat-staging` Vercel project. The step summary shows the deployment URL. When `STAGING_FE_URL` is set it also checks that `/`, `/join/<code>` and `/room/<code>/criteria` return 200 (SPA rewrite in `vercel.json`) and wakes the free Render backend.

Why a workflow: Vercel Hobby blocks Git-triggered builds of commits whose author is not in the Vercel team. The workflow deploys with the repository owner's token from a copy without `.git`, so the deployment is attributed to the owner. A separate project keeps staging on a public production domain (preview URLs sit behind Vercel login) with its own settings.

One-time setup (repository owner):

1. Vercel → **Add New → Project** named `swipeat-staging`, without connecting a Git repository (or disconnect it under Settings → Git), so only the workflow deploys it. Framework: Vite.
2. Vercel → Account Settings → **Tokens** → create a token with access to the team.
3. GitHub → this repository → Settings → **Secrets and variables → Actions**:

   | Kind     | Name                        | Value                                                                       |
   | -------- | --------------------------- | --------------------------------------------------------------------------- |
   | Secret   | `VERCEL_TOKEN`              | the token from step 2                                                       |
   | Secret   | `VERCEL_ORG_ID`             | team id (Vercel → team Settings → General → Team ID)                        |
   | Secret   | `VERCEL_STAGING_PROJECT_ID` | project id of `swipeat-staging` (Settings → General → Project ID)           |
   | Variable | `STAGING_FE_URL`            | staging domain, e.g. `https://swipeat-staging.vercel.app` (no trailing `/`) |
   | Variable | `STAGING_API_URL`           | optional; defaults to `https://swipeat-be-staging.onrender.com`             |

4. Render → `SwipEat-BE-staging` → Environment: set `FRONTEND_URL` to the same value as `STAGING_FE_URL` (CORS and share links), then redeploy.
5. Actions → **Deploy staging** → **Run workflow** on `dev`.

The `TEAM_SEED` place data is allowed on staging (demo / QA) but never on production (Spec v1.1 BR-41).

## Epic 2 foundation (T10)

Contract: `SwipEat-BE/docs/api-contract-epic2.md` v0.4.2, together with
`docs/place-data-decision.md` and the BA Response of 12 October. The BA response takes
precedence over conflicting v1.0 task wording.

- `src/api/context.ts`: options, Start, Cancel, own criteria GET/PUT/submit, group status,
  generate (including Proceed confirmation), state recovery and deck retrieval. Every JSON
  response is validated; AbortSignal and API error codes are preserved.
- `src/lib/context-validation.ts`: draft/submit validation. Radius supports only 1/3/5/10/15 km;
  No Preference is exclusive for cuisines. Empty dietary/allergy arrays are valid.
- `src/stores/context.ts`: in-memory private state scoped to room and participant. The state
  contains phase, own criteria, public group status and deck; local edits survive updates from
  another tab and a conflict can be resolved with `acceptServerCriteria()`. A new round resets
  criteria versions and local edits. Real criteria are not copied to localStorage.
- `watchContext()`: validates socket payloads, recovers with GET context/state after events,
  reconnect and visibility changes, aborts superseded requests, handles session/room termination
  and enforces the local expiry deadline. A provided `socket` is observed without connecting or
  disconnecting it; T11 can reuse its Lobby connection. A standalone observer owns its socket.
- Nested `/room/:roomCode/criteria`, `/status` and `/deck` routes recover before deciding the
  screen. Explicit `/criteria?edit=true` permits Edit/Review while COLLECTING/NO_MATCH.
  Waiting participants return to Lobby with `location.state.contextWaitingReason` for T11.

The criteria route provides T12, Group Status provides T13, and T14 supplies generation/no-match
screens and the deck handoff, described below; T11 adds the Lobby Start/waiting
UI. These tasks do not replace real BE integration (T17).

### Mock development and verification

Use `VITE_USE_MOCK=true`, restart Vite, and open `http://localhost:5173`. MSW handles REST;
context changes invalidate observers in the same tab and storage events update other tabs.
No real Socket.IO connection is opened for mock tokens. Mock data persists under
`swipeat:mock:context:v1` alongside the existing `swipeat:mock:rooms:v1` snapshot. These
snapshots contain synthetic test data, including fixture credentials, and exist only in mock mode.
Web Locks on localhost/HTTPS serialize mock requests across tabs; on insecure LAN HTTP the
fallback serializes requests within each tab. Real concurrency is enforced by the BE database.

For a development smoke check before T11 exists, run this in the browser console on the FE
origin (development only):

```js
const contextApi = await import('/src/api/context.ts');
const sessionApi = await import('/src/lib/session.ts');
const roomCode = 'FIVE00';
const participantToken = 'mock-token-FIVE00-1'; // public mock credential, never a BE token
const current = await contextApi.startContext(roomCode, participantToken);
sessionApi.saveSession(roomCode, { participantId: current.me.participantId, participantToken });
location.assign('/room/FIVE00/criteria');
```

Expected: the Personal criteria form restores the round. To exercise progression from the
console after navigation, re-import `contextApi` as above and submit the first three fixture
members:

```js
const contextApi = await import('/src/api/context.ts');
const input = {
  radiusKm: 3,
  budget: 'NO_PREFERENCE',
  cuisines: ['NO_PREFERENCE'],
  dietary: [],
  allergies: [],
};
await Promise.all(
  [1, 2, 3].map((n) => contextApi.submitCriteria('FIVE00', `mock-token-FIVE00-${n}`, input)),
);
await contextApi.generateDeck('FIVE00', 'mock-token-FIVE00-1', { proceedWithSubmittedOnly: true });
```

Expected: the observer moves to Status after submission and Deck after generation. Participants
4–5 remain room members but wait for the next round; they cannot retrieve the deck. `Cancel`
works only before generation or after No Match. Open a separate fixture round to check it.

For a fresh independent scenario, remove `swipeat:mock:context:v1` from this site's localStorage,
reload, and run the setup again. This resets all mock rounds without touching real BE data.

No-match fixture: submit `allergies: ['SESAME']` for one included participant. No fixture can
accommodate SESAME. Generation returns 422 and retains SUBMITTED criteria; unchanged retries
are refused. Edit/resubmit that participant with `allergies: []` to permit another generation.

Requests may include `x-swipeat-mock-error: <contract code>` to force errors without changing
app request shapes. On generation, `GENERATION_FAILED` and `NO_MATCHING_PLACES` also update
the round phase; other forced codes simulate HTTP failures only. A technical failure preserves
submitted members and Proceed exclusions for retry. The synthetic 24-place catalog supports
top-20, fewer-than-20 and zero-place outcomes; it is not the real seed or allergy advice.

Run `npm test`, `npm run lint`, `npm run build` and `npm run format:check` before a PR.
Tests cover HTTP/auth/wrappers, privacy, partial drafts, same-record multi-tab writes, concurrent
Start/Generate, Proceed exclusions, Cancel, No Match revision, technical retry, full rooms,
Host transfer, room closure during generation, stale recovery and terminal routing. Real sockets
and the catalog still require T17 integration checks.

## Context Collection Entry State (T11)

Lobby (`/room/:roomCode`) extends the EPIC 1 Lobby with the context-collection entry state
(US-01 / FR-01..FR-05, VE-01, VE-02, WF-01):

- **Host 'Start Context Collection' button**: Only visible to the Host. Disabled when `< 3`
  participants with an accessible explanation ("At least 3 participants are required to start context collection.").
  Enabled once 3 or more participants join. Clicking triggers `POST /context/start`, recovers state,
  and navigates the Host to `/room/:roomCode/criteria`.
- **Guest waiting message**: Non-host participants see "Waiting for the host to start context collection…".
- **Entry state badge**: Displays alongside the room code with states:
  - `Available` (`available`): when room has $\ge 3$ participants and no round in progress.
  - `In Progress` (`in-progress`): when context collection, generation, or no-match is ongoing.
  - `Completed` (`completed`): when the deck is ready (`DECK_READY`).
  - `Unavailable` (`unavailable`): when $< 3$ participants are present.
  - `Syncing` (`syncing`): while round recovery or reconnect is pending; Start remains disabled.
- **One context-event owner**: `watchContext` validates `context:started` / `context:cancelled`
  and performs ordered, cancellable recovery. The Lobby's `applyContextNavigation` makes one
  `contextRoute` decision using the recovered state, with `replace: true`. `watchLobby` owns
  membership/presence only and has no context callbacks registered on this page.
- **Recovery and errors**: reconnect/visibility recover the latest round; a failed context
  read keeps the Lobby visible with safe inline feedback and **Retry round recovery**.
  Start has an abort/unmount guard and a 10 s timeout; it leaves the Starting state after
  timeout and only re-enables after authoritative round recovery permits a new Start.
- **Late-joining Guest**: A guest joining an active round is excluded from the current round and
  sees the dedicated "Session in progress" notice ("A round is in progress – you will join the next one")
  and the "In Progress" badge, remaining in the lobby until the next round.
- Responsive mobile layout tested and verified at 375 px width.

## Personal Criteria Form (T12)

`/room/:roomCode/criteria` loads the supported choices from `GET /context/options` and restores
your own saved criteria from context recovery. It uses the existing Mango theme and native
radio/checkbox controls with keyboard focus, accessible groups and inline field errors.

- Radius, budget and cuisines are required for Submit. Radius accepts 1/3/5/10/15 km. Cuisine
  No Preference is exclusive; selecting a specific cuisine removes it. Dietary and allergy
  selections are optional, strict exclusions, and may be empty.
- **Save Draft** stores incomplete choices on the server. Ordinary edits are held in memory
  until Save Draft or Submit; refresh restores the last server-confirmed version. No real
  criteria are persisted in browser storage by the form.
- **Submit Criteria** validates every field, submits once and opens Group Status. Requests
  disable the form while pending; failures retain entered choices and show safe feedback.
- **Edit My Criteria** on Status and **Review My Criteria** after No Match open
  `/criteria?edit=true`. Opening alone never sends PUT. The first actual change to a submitted
  record saves it as Draft, so it must be submitted again. If this save fails, choices remain
  unsaved and the user may retry Save Draft; the previous submission remains authoritative
  until the server confirms the draft.
- A newer save from another tab updates a clean form. Dirty forms retain local changes and
  offer **Use Saved Version**, **Save My Changes** or **Submit My Changes**. An older HTTP save
  response cannot overwrite a newer confirmed criteria version.
- An edit view stays read-only when generation starts. A server-reported lock also disables
  editing if the following recovery fails. Deck-ready recovery still opens the deck route.
  Expired/closed rooms and invalid sessions use the boundary's existing terminal handling.

### Run and check the form with mocks

Before T11's Start UI is available, start Vite with mocks and use the fixture setup in the
T10 section above. These are synthetic mock credentials, not real backend sessions.

```powershell
$env:VITE_USE_MOCK = 'true'
npm run dev
```

1. Open `http://localhost:5173`, run the fixture setup in the browser console, and open the
   criteria route. Submit without required choices: all missing fields show feedback.
2. Select only a radius, Save Draft, then reload: radius is restored and the remaining required
   choices can still be empty. Edit without saving and reload: only the saved version returns.
3. Complete radius, budget and cuisines; leave dietary/allergies empty and Submit. Group Status
   opens. Edit My Criteria restores the submission; change a choice, observe Draft, then resubmit.
4. Open the same criteria edit link in a second tab. Make unsaved changes in the first tab, then
   Save Draft in the second: the first tab keeps its input and offers conflict resolution.
5. Use the T10 No Match scenario to reach Review My Criteria. Revise the submitted constraint,
   observe the round reopening, then submit again. Group progression is described under T13.
6. Check at 375 px and desktop widths: choices wrap without horizontal overflow. Tab reaches
   each group; arrows change a radio selection and Space toggles a checkbox. On missing fields,
   Submit focuses the first invalid group.

Component tests cover AC-02.1–02.6, saved-draft restore, server field errors, double submission,
cross-tab conflicts, stale save acknowledgments, No Match revision, reconnect/lock handling and
room expiry. Real Epic 2 REST/socket integration and physical-device QA remain T17/QA work.

## Group Completion Status (T13)

`/room/:roomCode/status` shows current-round participants, submitted/pending counts and
Host actions. Not Started / In Progress / Submitted and Reconnecting are separate badges;
no participant's criteria values or preference scores appear in the list.

- Uses the T10 observer for automatic updates after submit/edit, leave, grace expiry and Host
  transfer. A submitted participant in grace still counts. Host controls follow `me.role`;
  Guests see the waiting message and their own Edit link.
- Readiness comes from `canGenerate`, `requiresConfirmation` and `blockingReason`. With at least
  three submitted participants the Host can Proceed even if some are pending. A native dialog
  explains that pending participants stay in the room but leave this round, including the Host
  if the Host has not submitted. Only confirmation sends `proceedWithSubmittedOnly: true`.
  With everybody submitted, Generate sends no confirmation body.
- Cancel Round requires confirmation in COLLECTING / NO_MATCH, including when fewer than three
  participants remain. Success (204 or CONTEXT_NOT_STARTED) clears round data and returns to
  Lobby without clearing the session or calling Leave. A matching `context:cancelled` event
  clears private round data immediately, before recovery, on other tabs too.
- Group changes invalidate an open confirmation. Requests guard double clicks; progression is
  disabled while reconnecting, recovering, already generating, or unable to recover current
  state. The BE still revalidates permission/readiness and enforces atomic generation.
- **View Group Status** from Criteria uses `/status?view=true`, allowing unsubmitted members to
  inspect progress and an unsubmitted Host to Proceed. Default refresh/deep-link recovery is
  unchanged: unsubmitted members return to Criteria, waiting members return to Lobby. A Host
  explicitly viewing public Status can keep managing the round after being excluded by Proceed;
  this never grants criteria/deck membership. Included members still go to the deck when ready.
- The small Cancel/Generate mock guard-order mismatch noted in PR #13 is fixed: a missing round
  precedes NOT_HOST. A room Host need not be an included round member for Host actions.

**Host permissions (contract v0.4.2 §3.4 / §6.8):** Generate/Proceed and Cancel follow the
current room role, independently of round membership. Generate returns `{ deck: null }` to a
Host outside the round, including a Host excluded by Proceed. The FE accepts that success and
recovers public status; it never treats a null Generate deck as an error or as a private deck.
`GET /deck` and `deck:ready` still require a real deck and included round membership. Stateful
mocks redact both new (201) and existing (200) Generate responses for excluded/late Hosts.
T17 must verify these permissions and response bodies against the real BE.

### Run and check Group Status with mocks

Use `VITE_USE_MOCK=true` and the T10 console fixture setup. Navigate from the Criteria form with
**View Group Status**, or open `/room/FIVE00/status?view=true` after saving the mock session.

1. With fewer than three submissions, Generate is disabled with its reason. Save/submit criteria
   for fixture participants in the console and observe live badge/count updates without reload.
2. Submit members 1–3 only: Proceed opens a warning for the two pending members. Keep Collecting
   or Escape closes it without an API mutation. Confirm to generate for submitted members only.
3. To test an unsubmitted Host, submit members 2, 3 and 5 instead. Member 5 is in grace but their
   submission counts. Proceed warns that the Host will wait too; the Host receives no deck.
4. Open Proceed, then change another member's submission in the console. Confirmation becomes
   disabled until the Host reviews the updated group and opens a fresh warning.
5. On an independent round, Cancel and confirm: all open same-session tabs return to Lobby,
   with the existing session and room membership retained. Test with fewer than three members
   and in No Match too. Generation and finalized decks prohibit Cancel.
6. Verify Guest controls, Host transfer and the 10-person FULL00 fixture. At 375 px the list and
   dialogs wrap without horizontal overflow. Dialog focus is trapped, starts on Keep Collecting
   and returns to its trigger on dismissal; Escape is blocked during a pending request.

Use localhost/HTTPS for cross-tab mock locking. The mock catalog and presence fixtures do not
replace real Socket.IO/grace-period verification (T17). The room route owns the shared
transport; T11's Start/waiting behavior and T15's recovery use the single context-event
owner described above. T14 and T15 verification are documented in separate sections below.

## Generation, Deck Ready and No Match (T14)

T14 uses the prototype references **E2-08 Generating Master Deck**, **E2-09 Master Deck ready**
and **E2-10 No matching places**, with BA response §§14–16 and contract v0.4.2 taking precedence
over older prototype behavior.

- `/room/:roomCode/status` shows generation feedback for included members and an explicitly
  viewing room Host. Generation locks criteria and progression controls. A current-round
  `deck:generating` event locks the UI immediately while authoritative REST recovery is pending.
  The spinner respects reduced-motion preferences. The processing explanation does not claim
  per-step completion or display invented percentages: the contract only supplies round phases.
- Successful recovery automatically opens `/room/:roomCode/deck` for included round members.
  The ready screen displays the actual eligible count (1–20), the same-deck/same-order notice,
  and an accessible expandable list preserving server ids, names and rank order. No preference
  scores or individual criteria appear. Waiting/excluded members cannot render the deck.
- If any deck place has `metadataSource: "TEAM_SEED"`, the ready screen shows a demo-data
  notice: dietary/allergy information is fictional, for development/demo/testing only, and
  must not be used to make real dining decisions (contract §10.2 #12). Mixed-source decks
  show the notice too; decks without TEAM_SEED do not get a seed-specific notice.
- The deck route is the **Epic 2 handoff placeholder** specified in contract §6.9/§9. It does
  not implement Epic 3 swipe/vote controls or invent an Epic 3 API/route. There is no mandatory
  Continue click or automatic timer. Actual navigation into a future evaluation module must be
  connected when that module and its route exist.
- No Match retains submitted criteria, explains that mandatory constraints were not relaxed,
  offers **Review My Criteria**, and shows live public group status. Unchanged input stays
  blocked. A saved edit reopens COLLECTING; changed submissions and server readiness determine
  retry availability, including the existing Proceed confirmation when allowed. Unedited
  participants do not have to resubmit. Cancel remains available to the Host where permitted.
- Technical generation failure is a separate safe, retryable message: no partial deck is shown,
  submissions are retained, and only a current Host with recovered readiness can retry.
  Duplicate clicks remain guarded by T13. Generation failure feedback survives recovery within
  the active observer and clears when a new generation starts or the round changes.
- Mock storage has a private `lastFailure` development marker to emulate `deck:failed` across
  tabs and after reload. It is not an API/socket field. Real recovery has no persisted failure
  field in v0.4.2; a newly loaded real client restores COLLECTING/readiness, while clients that
  received `deck:failed` retain the failure notice. No request/response/event shape changed.

### Run and check T14 with mocks

Use `VITE_USE_MOCK=true`, restart Vite, and use the T10 fixture/session setup above. Submit all
five FIVE00 fixture participants to test ordinary generation without the Proceed dialog:

```js
const contextApi = await import('/src/api/context.ts');
const input = {
  radiusKm: 3,
  budget: 'NO_PREFERENCE',
  cuisines: ['NO_PREFERENCE'],
  dietary: [],
  allergies: [],
};
await Promise.all(
  [1, 2, 3, 4, 5].map((n) => contextApi.submitCriteria('FIVE00', `mock-token-FIVE00-${n}`, input)),
);
```

1. Open `/room/FIVE00/status?view=true` in two tabs with the same fixture session and click
   Generate. Both tabs should automatically reach the ready deck with the same ordered ids.
   Refresh: the saved deck is restored. Use the keyboard to open **View eligible places**.
2. For a smaller deck, on a fresh round submit `dietary: ['HALAL']` for one member and the
   default input for the rest. The synthetic fixture yields six eligible places; the heading
   must show six rather than a hard-coded 20. These are mock data, not the T03 seed catalog.
3. For No Match, on a fresh round submit `allergies: ['SESAME']` for one included member.
   Generate: No Match, no deck, unchanged retries blocked. Review restores your own criteria.
   Save/edit and resubmit that member with `allergies: []`; status updates live and generation
   becomes available according to readiness. Guests see Review but no Host actions.
4. On a fresh submitted round, simulate a technical failure in the console (development only):

   ```js
   const { env } = await import('/src/config/env.ts');
   await fetch(`${env.apiUrl}/api/v1/rooms/FIVE00/deck/generate`, {
     method: 'POST',
     headers: {
       Authorization: 'Bearer mock-token-FIVE00-1',
       'x-swipeat-mock-error': 'GENERATION_FAILED',
     },
   });
   ```

   Both tabs show the failure message while retaining submissions. Retry as Host: one deck is
   created and the error clears. A Guest sees the failure/waiting message without a retry action.

5. To inspect Generating slowly, use the console on a fresh submitted round. This pauses only
   the synthetic mock transaction; it is not a production endpoint:

   ```js
   const { mockRoomStore } = await import('/src/mocks/room-store.ts');
   const { mockContextStore } = await import('/src/mocks/context-store.ts');
   const job = await mockRoomStore.run(() =>
     mockContextStore.run(() =>
       mockContextStore.beginGenerate('FIVE00', 'mock-token-FIVE00-1', {}),
     ),
   );
   // Inspect locked controls / reduced-motion behavior, then complete the mock job:
   await mockRoomStore.run(() =>
     mockContextStore.run(() => mockContextStore.finishGenerate('FIVE00', job)),
   );
   ```

6. Check 375 px and desktop layouts, refresh/deep links, room expiry/closure during generation,
   and the T13 excluded-Host case. Generate must return `{ deck: null }` to an excluded/late
   Host for both first generation and idempotent retry; the Host sees public status without
   an invalid-response alert, while included members still receive the shared deck.
7. With the real seeded deck (T17), check the **Demo data** notice appears when a place has
   `metadataSource: "TEAM_SEED"`. `DeckStates.test.tsx` covers seed-only, mixed and non-seed
   responses; the synthetic mock catalog uses `MOCK_FIXTURE`, not TEAM_SEED.

Automated coverage includes AC-05.5 and AC-06.1–06.3, actual deck sizes, Host/Guest permissions,
immediate socket locking, failure recovery, duplicate retry clicks, ordered shared decks,
late/excluded membership and terminal screens. T17 still verifies real BE/socket behavior;
physical-device QA and the future Epic 3 evaluation module are not completed by mock checks.

## Validation, terminal states and recovery (T15)

T15 integrates the earlier recovery guards with T11's Lobby entry and contract v0.4.2.
This branch is rebased onto **PR #22's reviewed T11 (`e1ad3ce` on `dev`)**, after
PR #21 (`0c64cbc`). It preserves the reviewed timeout, single REPLACE navigation,
cancellable ordered recovery, inline errors and completed/waiting entry behavior.
Real BE/physical-device integration remains T17/QA.

### Implemented and verified

- A room-level transport owner keeps the same Socket.IO connection while Lobby, Criteria,
  Status and Deck exchange observers. Route changes remove observer listeners, not the
  shared connection. Leaving the room route, changing credentials or a terminal/session-ended
  event closes it. A disconnected connection stays marked reconnecting across route changes.
- Lobby uses authoritative context/state recovery on entry, reconnect, visibility and
  context events, including cross-tab mock changes. Ordinary `lobby:state` updates only
  update the membership observer; they do not launch another pair of recovery requests.
  Start is blocked during pending/failed
  recovery or reconnect; repeated Start clicks share one request and late responses cannot
  redirect a departed/replaced session. Retry uses safe messages.
- On context screens, Lobby/presence updates and other participants' criteria Save/Submit events are
  coalesced into a background recovery read (250 ms) when the round, phase and the caller's
  membership/role are unchanged. The caller's own criteria updates still recover privately.
  They do not show the blocking recovery banner or disable an editable criteria form. Events
  during a pending read queue one follow-up instead of repeatedly aborting the request.
  Initial load, reconnect and round/permission transitions still use blocking recovery;
  generation locks criteria immediately and supersedes any older background result.
- A transient network/server failure during a background read retries silently after 1 s,
  then 2 s, preserving local choices. A third failure exposes the normal safe Retry message.
  Foreground recovery errors and terminal/session errors remain visible immediately.
- In real mode, only the Lobby observer writes membership snapshots to the Lobby store,
  preserving its revision guards. Context recovery reads its own room snapshot for session/
  expiry validation. Mock mode uses the recovery snapshot because it has no Lobby socket.
- Included participants recover to Criteria, Status, Generating/No Match or the saved Deck.
  Late/excluded participants stay in Lobby; a waiting Host can explicitly **View Group Status**
  to use authorized Proceed/Cancel without gaining criteria/deck access. Cancel clears stale
  waiting flags and permits membership in the next round. Incoming events trigger recovery
  rather than assigning a guessed role/membership from a room-wide payload.
- Criteria editing, Save Draft and Submit remain blocked during disconnection, pending recovery
  and failed/untrusted recovery. The handlers re-check the live owner, round, membership, phase
  and recovery state before changing/sending values, rather than relying only on disabled buttons.
  Local edits are kept; a successful recovery unlocks valid collection again.
- The boundary distinguishes **Reconnecting…** from **Syncing your round…**, with accessible
  feedback shared by the Criteria, Status and Deck routes. Retry buttons are disabled while
  recovery is pending. A confirmed submit is not followed by navigation based on stale state
  when its recovery failed; it stays blocked until the latest state is recovered.
- Room Closed / Room Expired from REST or matching socket events replace every Epic 2 screen
  (Criteria, Status, Generating and Deck). Private state is cleared, later responses cannot
  restore it, and Back to Home requires a user click. Local expiry also covers collection,
  generation, No Match and finalized decks without waiting for the server's minute job.
- Criteria Locked keeps a read-only form and a visible warning; unsupported selections produce
  safe field errors without discarding entered choices. A later authoritative COLLECTING state
  can unlock the form after failed generation; a failed recovery cannot unlock it.
- Group Too Small has a distinct banner. Generation stays blocked and the current Host retains
  the existing Cancel action; removed participants and their criteria are excluded. The new
  banner does not add a Return to Lobby action that bypasses Cancel or round membership.
- Saved versions recover after refresh/reconnect. Newer same-session tab updates preserve local
  edits and offer Use Saved Version. Leave/session-ended cleanup works from every Epic 2 screen.
  No create/join/save/submit is performed merely to recover a page.

Prototype references: E2-11 Criteria locked, E2-13 Group too small, E1-10 Room expired,
E1-12 Reconnecting and E1-15 Room closed. Current BA/contract rules take precedence over old
prototype behavior, including late guests joining the room and waiting outside the round.

### Check the integrated T15 behavior

Use `VITE_USE_MOCK=true` and the T10 fixture setup. With a saved fixture session, open Lobby
and click **Start Context Collection** as Host. Guests wait for Start and included members
automatically enter Criteria. Fewer than three people disables Start with its reason.

1. Save a partial draft and reload `/room/FIVE00/criteria`: saved choices return. Submit and
   reload: recover to Status; an explicit `/criteria?edit=true` restores the edit view. Generate
   and reload: recover to the same ordered deck. Recovery does not create another participant.
2. Open the same draft session in two tabs. Make unsaved choices in tab A, save a different
   draft in tab B, and verify A keeps its changes with an update/conflict message. Use Saved
   Version in A: the saved values are loaded without silently overwriting B.
3. For a UI-only reconnect simulation in the development console:

   ```js
   const { useContextStore } = await import('/src/stores/context.ts');
   useContextStore.getState().setReconnecting(true);
   // Verify the banner and disabled form/actions; then recover through mock REST:
   useContextStore.getState().setReconnecting(false);
   window.dispatchEvent(new Event('swipeat:mock:context-changed'));
   ```

   This simulates FE connection state, not real Wi-Fi loss or Socket.IO reconnection. The browser
   verification also delayed/failed recovery requests to check that writes remain blocked and
   unsaved values survive Retry. Actual network/grace-period behavior remains T17/QA.

4. Use T14's paused-generation console fixture while viewing `/criteria?edit=true`: choices
   remain visible but read-only. Check the warning and Back to Group Status at 375 px.
5. Remove fixture guests from another browser tab until two remain. Public Status updates to
   Group Too Small; Generate is disabled and the Host can use the existing confirmed Cancel.
6. Run `npm test` for REST/socket terminal cases on every screen, local expiry, stale responses,
   unsupported selections, reconnect recovery, same-session Leave and initial-load Retry guards.

7. Open the same Host session in two tabs on Lobby; Start in one and check both enter Criteria.
   Open Group Status and Cancel; both recover to Lobby, keep their sessions and can Start a
   new round. A late participant remains waiting until Cancel/new Start. The waiting message
   must not be kept merely because old navigation state contains a waiting reason.
8. Transfer Host to a late participant using the existing Leave flow. The new Host gets
   **View Group Status**, can Proceed/Cancel and still cannot retrieve the current round deck.
9. `LobbyContextRecovery.test.tsx` exercises the real route hierarchy and both observers with
   a controlled socket: exactly one factory call, no disconnect during Lobby/round transitions,
   reconnect guards, new-round membership, late Start responses, safe Retry and terminal cleanup.
   This verifies FE lifecycle behavior, not server grace timers or real Wi-Fi loss.
10. While editing criteria, send repeated `lobby:state` / context presence events, or have
    another participant save/submit criteria, and delay
    the background state read. Choices must remain enabled and preserve every selection.
    Reconnect must still block edits until recovery finishes, and generation must lock them
    immediately. A stale context-recovery Lobby response must not replace a newer broadcast.
    A brief failed background read must keep choices enabled and retry; repeated failures
    must surface safe feedback. Closed/expired rooms must terminate immediately.

T15 review follow-up preserves the merged T11 behavior while giving `watchContext` sole
ownership of Lobby context events. `watchLobby` only attaches its optional legacy context
listeners when callbacks are supplied; the Lobby supplies none, so a malformed context
event reports once. Membership stays owned by `watchLobby`; private criteria and round
recovery stay owned by `watchContext`.

### Dependency and release verification

- [x] Integrate merged PR21/PR22 behavior and room-level socket ownership.
- [x] Add integrated recovery/permission/route/socket regression coverage.
- [ ] Verify the combined T11/T15 CI and merged dev build after review.
- [ ] Run physical-device, real-network/grace-period and real-BE checks in T17/QA.

The FE follows contract v0.4.2, including `{ deck: null }` for Generate by a Host outside the
round. Socket shapes are unchanged. Do not mark the task/release Done solely from mock tests:
review, merged dependency verification and the agreed QA checks still apply.

## Epic 2 real backend integration (T17)

Run with `VITE_USE_MOCK=false` against the migrated, seeded BE and an exactly matching
`FRONTEND_URL`. The [T17 integration guide](docs/epic2-integration.md) includes PowerShell
setup using the BE repository defaults, optional local ports/database settings, an opt-in
`VITEST_MAX_WORKERS` limit, and a repeatable `npm run test:integration:real` browser smoke
check. The current contract reference is BE v0.5.0 (Spec v1.1); the recorded runtime checks
cover implemented v0.4.3 behaviour. The guide identifies the remaining v0.5.0 work and
records the five manual lifecycle checks separately from the automated smoke runner.

Use the [Epic 2 demo script](docs/epic2-demo.md) for the Sprint review. Local smoke checks
are separate from Vy's T20 Playwright suite and the final QA/release Definition of Done.
T15 PR #18 is merged into `dev` as `13e0b6f`. T17 includes that merged baseline;
the integration guide records the remaining QA and release checks.

## End-to-end tests with Playwright (T20)

Browser tests drive the real frontend and backend with one isolated browser per participant: `E2E_ENV=staging npm run test:playwright` (or against a local stack with `npm run test:playwright`). The scenarios, variables and known issues are in [`playwright/README.md`](playwright/README.md). `npm test` (Vitest) does not run them.

## Epic 3 foundation (T03, AB#84)

Baseline: Epic 3 BA specification v1.2 (03 Nov 2026) and
[API/socket contract](https://github.com/jesseng101/SwipEat-BE/blob/dev/docs/api-contract-epic3.md).
T03 was validated against v0.2.1 at BE `7cdd237`; the BE document is the single source of truth.
No contract copy is maintained in this repo.
The contract is the transport source of truth when older task examples differ:
status uses `{roundId, roster, updatedAt}`, and the draft key/schema follows §6.

- `src/api/voting.ts` / `voting-schemas.ts`: typed entry, status, Submit and
  Check Status; validates success payloads and preserves a validated own ballot
  on conflict. Requests time out after 10 seconds; an uncertain Submit never
  reports acceptance. Caller cancellation remains cancellation.
- `src/stores/voting.ts`: room/session/round/deck-scoped private in-memory state
  and local transitions. No reducer makes network requests or persists drafts.
- `src/lib/voting-realtime.ts`: shares the room transport, recovers on reconnect,
  ignores other-round/older events, makes Submitted absorbing even at equal
  timestamps, and clears scoped content on terminal/session change/unmount.
- With `VITE_ENABLE_EPIC3_VOTING=true`, included participants enter `/room/:roomCode/vote` after Epic 2
  DECK_READY. Existing `/room/:code/deck` links also hand off there. Waiting and
  excluded participants remain in Lobby, including a Host outside the round.
- `VotingPage` renders the interactive Swipe screen (T09, `SwipeDeck` around Huy's T08 PlaceCard)
  and the existing Leave control: Like / Pass / Undo buttons, a horizontal swipe and Left/Right arrow
  keys all call the store's `choose` / `undo` (one choice per card, single-step Undo, disabled
  visibly while syncing). T09 connects the shared T10 draft module for save/restore/cleanup.
  Review/Confirm remain T12/T13. T11 owns multi-tab coordination; T14/T15 now supply
  the submitted/terminal screens and public status panel.

### Mock development and verification

Set `VITE_USE_MOCK=true` and `VITE_ENABLE_EPIC3_VOTING=true`, restart Vite, and complete the Epic 2 flow with three
participants to reach the voting shell. No running BE is required.
Alternatively use the fixture console setup on the app's development origin:

```js
const code = 'FIVE00';
const token = 'mock-token-FIVE00-1';
const context = await import('/src/api/context.ts');
const session = await import('/src/lib/session.ts');
const state = await context.startContext(code, token);
session.saveSession(code, {
  participantId: state.me.participantId,
  participantToken: token,
});
const input = {
  radiusKm: 3,
  budget: 'NO_PREFERENCE',
  cuisines: ['NO_PREFERENCE'],
  dietary: [],
  allergies: [],
};
for (const n of [1, 2, 3]) await context.submitCriteria(code, `mock-token-FIVE00-${n}`, input);
await context.generateDeck(code, token, { proceedWithSubmittedOnly: true });
location.assign(`/room/${code}/deck`);
```

On the resulting voting page, development console verification can exercise the
foundation without claiming the interactive tasks are complete:

```js
const store = (await import('/src/stores/voting.ts')).useVotingStore;
const api = await import('/src/api/voting.ts');
const token = (await import('/src/lib/session.ts')).getSession('FIVE00').participantToken;
// These actions are local only; inspect Network to confirm zero ballot POSTs.
for (const p of store.getState().entry.places) store.getState().choose(p.placeId, 'PASS');
store.getState().confirm();
store.getState().cancelConfirm();
// Emulate an explicit Confirm for the mock API smoke check:
store.getState().confirm();
store.getState().submitting();
const s = store.getState();
const body = {
  roundId: s.entry.roundId,
  deckId: s.entry.deckId,
  deckVersion: s.entry.deckVersion,
  choices: s.entry.places.map((p) => ({ placeId: p.placeId, decision: s.choices[p.placeId] })),
  superLikePlaceId: s.superLikePlaceId,
};
await api.submitBallot('FIVE00', token, body); // ACCEPTED; mock event locks the shell
await api.submitBallot('FIVE00', token, body); // ALREADY_ACCEPTED, same ballot
await api.getMyBallot('FIVE00', token); // authoritative SUBMITTED
```

Mock controls: import `mockVotingStore` from `/src/mocks/voting-store.ts` and use
`configure('FIVE00', {size: 1})`, `{size: 12}` or `{size: 20}` before entry (start
with an upstream deck large enough). `{error: 'DECK_INVALID'}` and the other
contract errors simulate rejected reads/writes. `{timeout: true}` simulates a send
that was not accepted; `{loseResponse: true}` accepts but drops its HTTP response,
so status recovery can still lock the ballot. Clear with `configure(code, {})`.
Tests can also force errors with `x-swipeat-mock-error`.

MSW emulates accepted server ballots in `swipeat:mock:ballots:v1` localStorage so
independent mock tabs share server state. This is **mock server storage**, not
T10 draft persistence; no production voting code uses it. Room and context mocks
must be reset along with `mockVotingStore.reset()` for a clean fixture run.

### Integration boundaries

- T10/T11 (Đức) owns draft save/restore/cleanup and editor leases. T03 exports the
  contract `LocalVoteDraft` type and read-only state hooks; it does not claim
  refresh restoration, disk cleanup or single-editor enforcement is implemented.
- T05/T07 (Đức) still implements real Submit/Check Status and terminal events.
  Their contract shapes are available for MSW now; real integration is T17.
- Merge order confirmed by Thy's re-review of `e67593c`: T03 (#40), then rebase
  T15 (#32) onto it, then T14 (#33). Their rebases/integration are still pending;
  this PR does not modify their branches.
- `src/api/types.ts` and `src/api/voting-schemas.ts` are the shared DTO/validation
  definitions. `src/api/voting.ts` re-exports schemas and aliases `getVotingEntry`
  to `getVoting` for **names only**. These exports do not make #32/#33 compatible
  as-is: consumers must use `roundId`/`me` on entry and the full timestamped status
  object (`{roundId, roster, updatedAt}`), not an array. Rebase their implementations
  and fixtures onto the shared contract rather than copying older validators.
- `watchVoting` is the one route-level observer, shared by the voting page and the Submitted/Waiting
  screen (T14), and `src/lib/vote-roster.ts` (`mergeVoteRosters`) is the only roster merge rule used by
  the store. `VotingPage` renders T15's `VoteStatusPanel` from the store roster. The Submitted screen
  has no fetch or socket lifecycle of its own: it reads the store, so a 401 is terminal, a
  background error never replaces Submitted, and `ROUND_ADVANCED` keeps an accepted voter on
  Submitted (the device draft is still cleared).
  The Submitted/Waiting screen (T14) lives under the canonical voting route at
  `/room/:roomCode/vote/submitted`. Reuse a single shared price-level
  validator once #32's `priceLevelSchema` is reconciled; do not keep competing enums.
- T10 uses the contract section 6 `LocalVoteDraft` (`schemaVersion`,
  `choices: Record<string, BallotDecision>`, and scoped participant/round/deck identity). `src/lib/vote-draft.ts`
  is the only persisted draft implementation; the provisional `ballot-draft.ts` from #33 was removed
  and the Submitted screen clears drafts through `clearVoteDrafts`.
- Recovery applies the timestamped `/voting/status` roster with entry atomically.
  A newer socket roster cannot be replaced by an older REST snapshot or an
  untimestamped entry. Equal timestamps still have the BE-documented membership
  limitation; a monotonic BE revision is a separate coordinated change.
- Transient background read failures (network/timeout/5xx) preserve the active
  phase, including Confirm and Submitting, and show a non-blocking notice. Initial
  load failures and deterministic deck/round errors use blocking Error; choices
  remain in memory until valid recovery or lifecycle cleanup.
  T13 must call `submitFailed(scope, code, httpStatus?)` when its POST fails or times
  out, rather than `fail()` (which is for background reads). A transient or invalid
  ballot submit failure returns to Review with choices and Super Like intact;
  deck/round/invalid-response failures block further editing. Accepted/terminated
  votes and obsolete scopes cannot be unlocked by a late submit failure.
  T13 owns Retry/Check Status UI and must explicitly recover and validate the own
  original ballot from `BallotConflictError` or `GET /voting/ballot/me` before calling
  `accept()`. `ALREADY_SUBMITTED_CONFLICT` alone does not map to Submitted; this
  foundation does not claim that the conflict/submit coordinator is implemented.
  Visibility recovery skips a fresh snapshot for 30 seconds; reconnect and actual
  invalidation still reconcile. T09 controls must visibly disable/show syncing
  while `recovering` or `reconnecting`, matching the store's mutation guards.
- `VITE_ENABLE_EPIC3_VOTING` defaults to **false**. The deployed Epic 2 handoff
  remains `/room/:roomCode/deck`, with its eligible list and TEAM_SEED notice.
  Direct voting URLs also return to that deck when disabled. Enable the flag only
  for T03 development or once the interactive flow and backend are ready; remove
  the temporary gate as part of the reviewed T09/integration handoff. Existing
  Epic 2 QA scenarios retain the deck screen with the default configuration.

Run `npm test`, `npm run lint`, `npm run build` and `npm run format:check`.
`npm test` includes the T03 schema/API, state machine, mock privacy/idempotency,
socket/recovery and route handoff tests; it does not run QA Playwright.

## Epic 3 Swipe and draft integration (T09, AB#89)

T09 continues PR #46 on `feature/epic3-swipe-screen`, reusing the existing T08
PlaceCard and the T03 store/observer. Its transport and draft scope follow the
BE Epic 3 contract **v0.2.2**, including section 6's `LocalVoteDraft` shape.

- Like/Pass buttons, horizontal touch/pointer gestures and Left/Right arrow keys
  use the same guarded store actions. One card consumes one action; double-clicks,
  held keys, cancelled/vertical gestures and stale pointer releases do not consume
  an extra card. Buttons retain keyboard focus when the card changes.
- Undo reopens only the immediately preceding card. After Undo it stays disabled
  until another forward choice. The actual final card (N=1..20) goes directly to
  the existing Review shell; there is no swipe Undo in Review. T12 owns Review
  toggles and Super Like UI; T13 owns Confirm/Submit/Retry/Check Status.
- Syncing controls remain visible and disabled. View Details blocks vote inputs.
  A persistent polite live region announces decisions/Undo; Review receives focus
  after the final choice. No server request carries in-progress choices.
- `watchVotingDraft` is a T09 adapter around the one T10 `vote-draft.ts` storage
  implementation. The route observer owns its lifecycle. Matching drafts restore
  cursor, choices, Review, Super Like and valid one-step Undo before editing.
  Every local change is saved synchronously; hydration/background refresh/read-only
  changes do not rewrite a draft. Storage failures show a warning and retain memory.
- Accepted votes, terminal/eligibility/session loss and explicit Leave clear saved
  drafts. Ordinary navigation/refresh retains unfinished data; old scopes cannot
  write into a replacement session. Invalidated snapshots and mismatched drafts
  are not restored, and a new round sweeps stale participant/round drafts.

### Manual verification

Use `VITE_USE_MOCK=true` and `VITE_ENABLE_EPIC3_VOTING=true`, restart Vite, and
follow the fixture setup in the T03 section above. The flag stays off by default
until the remaining voting screens and integration are ready.

1. Like a card, Pass another, then Undo once. Confirm the next Undo is disabled.
2. Refresh before the last card: choices, progress and the valid Undo window remain.
3. Complete the deck by buttons or keyboard. The last card opens Review immediately;
   refresh restores Review. Inspect Network: there are no ballot POSTs during voting.
4. Check mobile horizontal swipe, a short/vertical drag, double-click and held arrow
   key; progress must advance only for an intentional single choice. Open/close View
   Details without advancing, then continue with keyboard focus intact.
5. Block draft writes (or simulate quota exhaustion): warning appears, controls still
   work in memory. Submit acceptance/room termination must clear the saved draft.
6. Test N=1, 12 and 20 using the T03 mock size configuration before entering voting.
   Those size overrides are development fixtures; reset them for a new scenario.

`npm test` includes card/input, store, draft-lifecycle and routed flow regressions.
Browser verification uses Edge with MSW and a 375px touch-emulated viewport; it is
not a physical-device test or the full real-backend T17/QA run.

### T11 coordination (merged)

PR #44 is merged and the shared lease hook is active on the voting route. T17
verifies real two-tab Take Over and Submitted lock/cleanup, including the guard
against restoring a draft into an uncertain submission. See the
[Epic 3 integration guide](docs/epic3-integration.md) for current evidence and QA limits.

## Epic 3 Review & Finalize (T12, AB#94)

Built from T09 PR #46 head `1787a28` on `feature/epic3-review-finalize`.
This change depends on #46 and must follow it into `dev`; its draft PR targets
`feature/epic3-swipe-screen` so reviewers see only T12 changes.

- WF-02 shows Liked/Passed groups in locked-deck order, with each place once.
  Like toggles immediately move the row, restore focus to its toggle in the new
  group and announce the change through the existing persistent live region.
- Super Like is optional and limited to one currently Liked place. Its pressed
  buttons assign, clear or transfer it; moving that place to Passed clears it.
  All-Passed remains valid with Submit enabled and Super Like unavailable.
- `isCompleteBallot` is shared by the UI and the store confirmation guard:
  exactly N explicit LIKE/PASS choices, no extra ids and a valid optional Super Like.
  Missing/unsupported choices are never interpreted as Pass. Invalid local data
  disables Submit and asks for a refresh/recovery rather than inventing choices.
- T09/T10 synchronously save Review toggles and Super Like. Refresh restores the
  same choices and assignment; public vote status still contains status only.
- Review mutations are disabled during recovery/reconnect, read-only ownership,
  confirmation and known `SUBMISSION_UNCONFIRMED`. Live store/scope checks reject
  stale UI actions after server acceptance or session/phase changes.

### Submit handoff to T13

T12 supplies the local `CONFIRM` transition and complete-ballot guard. T13 replaces
its original read-only placeholder with the required WF-05 modal and explicit
Confirm Submit / timeout / Check Status protocol documented below. Opening the
modal or cancelling it still sends no ballot.

### Verification

Enable `VITE_USE_MOCK=true` and `VITE_ENABLE_EPIC3_VOTING=true`; use the T03 fixture
setup and complete the deck through the T09 controls.

1. Toggle a Passed place into Liked and back; confirm each place occurs once, rows
   stay in deck order, focus follows the toggle and the new group is announced.
2. Like two places. Assign Super Like to the first, transfer to the second, clear it
   and assign it again. Move that place to Passed and verify the assignment clears.
3. Use only keyboard Tab/Enter/Space for Review controls. Check the pressed states
   and focused controls as the row changes groups. Try mobile and desktop widths.
4. Refresh Review: choices and optional Super Like restore. Open Submit Vote and
   Cancel: both must send zero ballot POSTs; all-Passed is valid without a Super Like.
5. During recovery/read-only/known unconfirmed state, Review must not mutate choices.
   Accepted/terminal states hide editable Review. T11 and T13 are now integrated;
   current real-backend verification is documented in the T17 guide.

Run `npm run lint`, `npm run build`, `npm run format:check` and `npm test`.
Component/store tests cover AC-06.1..06.3 and AC-07.1..07.4, exact coverage for
N=1/12/20, invalid state guards, draft restore and no network writes before Confirm.

## Epic 3 Confirm Submit & recovery (T13, AB#98)

Branch `feature/epic3-confirm-submit` starts at T12 head `6ace2b2` (PR #47),
which itself depends on T09 #46. Keep the stacked diff scoped to T13; synchronize
and retarget after its parent merges. BE contract v0.2.2 remains authoritative.

- WF-05 is a native modal with Like/Pass counts, optional Super Like, an irreversible
  warning and Cancel / Confirm Submit. Cancel, Escape and backdrop send nothing.
  Focus starts on Cancel, stays inside the modal and returns to Submit on cancellation.
- Only explicit Confirm starts one POST. Controls leave confirmation immediately;
  repeated clicks cannot create a second request. Success/ALREADY_ACCEPTED locks the
  own ballot, clears the draft and shows Submitted / Waiting with the shared roster.
- Transport timeout (10 seconds), network/5xx or an invalid acknowledgment keeps
  the complete ballot in `UNCONFIRMED`. Review remains read-only, including after
  background recovery or ownership changes. Check Status never POSTs. Retry first
  GETs `ballot/me`: Submitted locks without resending; Pending permits resending
  the same captured ballot only. A failed GET never permits a resend.
- A small `swipeat:vote-submit:<participantId>:<roundId>` marker stores deck identity
  and a conflict flag only, never choices. The existing T10 draft still owns all
  private ballot data. The marker prevents refresh from reopening uncertain choices;
  acceptance, terminal state and explicit Leave clear it. Blocked storage warns that
  unsent state may not survive refresh. No local marker ever proves acceptance.
- A conflicting request displays the original authoritative locked state. An absent
  or invalid original ballot permits Check Status only, never another POST.
  Definitive ballot validation rejection permits correction; stale-deck errors block
  the form and room/session/eligibility termination clears private state.
- Late results are scoped to the participant session, round and deck. Unmount aborts
  requests, and old results cannot replace Submitted, terminal or replacement scopes.

### Verification and integration boundaries

With both `VITE_USE_MOCK` and `VITE_ENABLE_EPIC3_VOTING` enabled, complete a deck,
open Submit and check the summary and keyboard focus. Cancel/Escape/backdrop must
send zero ballot requests. Confirm must lock after authoritative acceptance.
For timeout/recovery fixtures use `mockVotingStore.configure` from the T03 mock
instructions (`timeout`, `loseResponse`). Check Status must not send; Retry must
check status before sending and retain the original choices. Keep the same fixture
deck size across reloads; a changed deck intentionally invalidates a stored draft.

Run lint, build, format and the Vitest suite. Tests cover confirmation/cancellation,
10-second API timeout, double submits, uncertain status, equivalent retry, conflict,
draft cleanup/refresh, ownership changes and stale results. Browser checks use Edge
with MSW at 375px and desktop; they do not constitute physical-device or real-BE QA.

## Epic 3 real-backend integration (T17, AB#105)

All FE/BE implementation dependencies are merged. The current API baseline is BE
contract **v0.2.5**; earlier task sections retain their original implementation
versions. [The T17 integration guide](docs/epic3-integration.md) documents local DB
setup (including Prisma Client generation), the merged Submitted route policy,
transport-failure scenarios, staging rollout and remaining manual acceptance.

Run `npm run test:integration:epic3` against a running real FE/BE stack; it extends
PR #49 with keyboard/mobile, status-first recovery, conflict and multi-tab cleanup.
`npm test` remains the separate Vitest suite. The browser checks do not replace a
physical-device/screen-reader QA run or prove that the deployed staging FE has its
voting flag enabled. The reviewed staging workflow enables voting on its next dev deployment, with
`STAGING_ENABLE_EPIC3_VOTING=false` available as an explicit opt-out; the application
and production defaults stay off. The deployed staging FE must still be verified
after that deployment.

## Troubleshooting

- **Blank page or `Invalid environment variables`** – `.env` has a wrong value; copy `.env.example` again.
- **No `[MSW] Mocking enabled.` in the console** – check `VITE_USE_MOCK=true`, restart `npm run dev`, then hard-reload. Some embedded or private browser windows block service workers; the app then falls back to the real API and logs a warning.
- **Port 5173 already in use** – stop the other process, or run `npm run dev -- --port 5174` and set the backend's `FRONTEND_URL` to match.
- **CORS error when calling the backend** – the backend's `FRONTEND_URL` must be exactly `http://localhost:5173` (or the port you use).

## Epic 4 frontend foundation (T14)

Run Vite with `VITE_USE_MOCK=true` and `VITE_ENABLE_EPIC3_VOTING=true`.
Create a mock room with three members, submit criteria and generate a deck.
In the browser console, use the room code of that mock room:

```js
const { setMockResult } = await import('/src/mocks/result-store.ts');
setMockResult('FIVE00', 'direct');
```

Open `/room/FIVE00/result` in the same mock session. Switch fixtures to
`voting`, `finalizing`, `tie`, `all-pass`, `forced`, or `forced-no-positive`
to check recovery without a live backend. A tie fixture needs two deck places.
The fixture triggers a refetch on the Result route. These fixtures are in-memory
and reset on a full reload. On the Result route, verify the winner snapshot,
trigger and method labels, and counted votes. The tie fixture keeps the winner
hidden until the T17 roulette is integrated. Rematch entry points are wired in
T19, and T18 supplies the pending-voter end-of-round flow.

and reset on a full reload. The Result route currently shows the foundation
placeholder. T16 supplies the presentation and T18 supplies the pending-voter
end-of-round flow.

### Force Finish (T15) with MSW

After generating a deck for a room of at least three people, use the mock
fixture above with `setMockResult('FIVE00', 'voting', 2)` in the Host tab.
Open voting status as the Host. Force Finish should show the counted and pending
counts in the confirmation. Cancel should keep the round open. Confirm should
open the Result route. Use `'voting', 1` to check the insufficient votes state.
Abandon Voting has a separate control and confirmation in T28.
