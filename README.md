# SwipEat – Frontend

**Decide where to eat, together.** SwipEat lets a group open a room, share their dining constraints privately, swipe on the same shortlist of restaurants and get one agreed place to eat. No sign-up, no app install.

This repository contains the mobile-first web client. The API and realtime server live in [SwipEat-BE](https://github.com/jesseng101/SwipEat-BE).

[![CI](https://github.com/jesseng101/SwipEat-FE/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/jesseng101/SwipEat-FE/actions/workflows/ci.yml)
![React 18](https://img.shields.io/badge/React-18-61DAFB?logo=react&logoColor=black)
![TypeScript 6](https://img.shields.io/badge/TypeScript-6-3178C6?logo=typescript&logoColor=white)
![Vite 8](https://img.shields.io/badge/Vite-8-646CFF?logo=vite&logoColor=white)
![Tailwind CSS 4](https://img.shields.io/badge/Tailwind_CSS-4-06B6D4?logo=tailwindcss&logoColor=white)
![Socket.IO 4](https://img.shields.io/badge/Socket.IO-4-010101?logo=socketdotio&logoColor=white)

## Live demo

### 👉 [swipeat-dusky.vercel.app](https://swipeat-dusky.vercel.app)

| Environment | Branch | Web app                                                          | API                                                                                      |
| ----------- | ------ | ---------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| Production  | `main` | [swipeat-dusky.vercel.app](https://swipeat-dusky.vercel.app)     | [swipeat-be.onrender.com](https://swipeat-be.onrender.com/api/v1/health)                 |
| Staging     | `dev`  | [swipeat-staging.vercel.app](https://swipeat-staging.vercel.app) | [swipeat-be-staging.onrender.com](https://swipeat-be-staging.onrender.com/api/v1/health) |

> The API runs on Render's free plan and sleeps when idle. Before a demo, open the API link and wait for `{"status":"ok"}` (this can take 45–90 seconds).

## Try it in 2 minutes

A round needs **at least 3 participants**. To try it alone, use three devices or three separate browser profiles (tabs in the same profile share one participant).

1. **Create a room.** Open the app, tap _Create room_, enter a nickname and pick a location (for example one of the Ho Chi Minh City presets).
2. **Invite.** Share the invite link or the 6-character room code. Two more people join with their own nicknames.
3. **Start.** The host starts context collection.
4. **Set your criteria.** Everyone submits radius, budget, cuisines and any dietary needs or allergies. Nobody else sees your answers.
5. **Generate the deck.** The host generates a shared shortlist of up to 20 places.
6. **Swipe.** Like or pass each place, review your choices, optionally give one Super Like, then submit.
7. **Get the result.** When everyone has voted (or the host force-finishes), the winning place appears. A tie is settled with an animated roulette.
8. **Not feeling it?** Request a rematch for a new round with different places.

## Features

- **Rooms and lobby:** join by link or code without an account, live participant list, host transfer, automatic reconnection after a dropped connection.
- **Private criteria:** saved drafts, group completion status without revealing answers, clear handling of "no matching places".
- **Swipe voting:** touch gestures, buttons and arrow keys, one-step undo, review screen, Super Like, local draft that survives a refresh, explicit take-over when the same vote is open in two tabs.
- **Safe submission:** a timed-out submit is checked against the server before any retry, so a vote is never counted twice.
- **Results and rematch:** winner card, tie roulette, force finish and abandon controls for the host, rematch requests, copying your criteria from the previous round.
- **Built for phones:** designed at 375 px, centered column on desktop, keyboard navigable, live-region announcements and reduced-motion support.

## Tech stack

| Area       | Technology                                        |
| ---------- | ------------------------------------------------- |
| UI         | React 18, TypeScript 6, Tailwind CSS 4            |
| Build      | Vite 8                                            |
| Routing    | React Router 7                                    |
| State      | Zustand 5                                         |
| Realtime   | Socket.IO client 4                                |
| Validation | Zod 4 (forms, API responses, socket payloads)     |
| Mock API   | MSW 2                                             |
| Testing    | Vitest 4, Testing Library, Playwright             |
| Location   | Photon (OpenStreetMap) place search, plus presets |
| Hosting    | Vercel                                            |

## Routes

| Path                             | Screen                                   |
| -------------------------------- | ---------------------------------------- |
| `/`                              | Home: create a room or enter a code      |
| `/create`                        | Create a room                            |
| `/join/:roomCode`                | Join a room (invite links land here)     |
| `/room/:roomCode`                | Lobby                                    |
| `/room/:roomCode/criteria`       | Personal criteria form                   |
| `/room/:roomCode/status`         | Group completion status, deck generation |
| `/room/:roomCode/deck`           | Deck ready, hands over to voting         |
| `/room/:roomCode/vote`           | Swipe, review and submit                 |
| `/room/:roomCode/vote/submitted` | Waiting for the rest of the group        |
| `/room/:roomCode/result`         | Result, tie roulette and rematch         |

## Getting started

### Prerequisites

- Node.js 24 LTS and npm (the repository ships an `.nvmrc`)

### Option A: mock API, no backend needed

```bash
npm ci
cp .env.example .env        # PowerShell: Copy-Item .env.example .env
```

Set `VITE_ENABLE_EPIC3_VOTING=true` in `.env` to include voting and results, then:

```bash
npm run dev                 # http://localhost:5173
```

API calls are answered in the browser by MSW; the console shows `[MSW] Mocking enabled.`. Place search still needs internet access, but the location presets work without it.

### Option B: full stack with the real backend

1. Start [SwipEat-BE](https://github.com/jesseng101/SwipEat-BE) on port 4000 with `FRONTEND_URL=http://localhost:5173`, a migrated database and seeded places.
2. In `.env` set:

   ```env
   VITE_API_URL=http://localhost:4000
   VITE_USE_MOCK=false
   VITE_ENABLE_EPIC3_VOTING=true
   ```

3. Run `npm run dev` and open <http://localhost:5173>.

## Environment variables

| Name                       | Default                 | Description                                                                                                                   |
| -------------------------- | ----------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `VITE_API_URL`             | `http://localhost:4000` | Backend origin, used for REST and Socket.IO                                                                                   |
| `VITE_USE_MOCK`            | `false`                 | `true` serves the API from MSW in the browser (`.env.example` sets `true`)                                                    |
| `VITE_ENABLE_EPIC3_VOTING` | `false`                 | `true` enables swipe voting and results. When off, the flow stops at the deck-ready screen. Production and staging set `true` |

Values are validated at startup and baked into the bundle at build time: restart Vite after changing them, and never put secrets in a `VITE_*` variable.

## Scripts

| Command                          | Description                                         |
| -------------------------------- | --------------------------------------------------- |
| `npm run dev`                    | Dev server with hot reload on port 5173             |
| `npm run build`                  | Type-check and build to `dist/`                     |
| `npm run preview`                | Serve the production build locally                  |
| `npm run lint`                   | Run ESLint                                          |
| `npm run format`                 | Format with Prettier                                |
| `npm run format:check`           | Check formatting                                    |
| `npm run typecheck`              | Type-check without building                         |
| `npm test`                       | Run all Vitest tests once                           |
| `npm run test:watch`             | Run Vitest in watch mode                            |
| `npm run test:unit`              | Run the tests under `src/`                          |
| `npm run test:e2e`               | Run the Vitest flow tests under `e2e/`              |
| `npm run test:playwright`        | Playwright, `epic2` project (build with voting off) |
| `npm run test:integration:epic3` | Playwright, `epic3` project (build with voting on)  |
| `npm run test:integration:real`  | Browser smoke check against a running real stack    |
| `npm run test:playwright:report` | Open the HTML report of the last Playwright run     |

## Testing

- **Unit and component tests** sit next to the code as `*.test.ts(x)` and run against the same MSW handlers as mock mode.
- **Flow tests** in `e2e/` cover onboarding, session recovery, leave and host transfer in Vitest.
- **Browser tests** in `playwright/` drive the real frontend and backend with one isolated browser context per participant. They are not part of `npm test`. To run the Epic 2 suite locally, start both apps first; `E2E_BASE_URL` and `E2E_API_URL` override the targets.

## Project structure

```
├── e2e/            Vitest flow tests
├── playwright/     Browser tests against a real backend
├── public/         Static assets, MSW worker (generated, do not edit)
└── src/
    ├── main.tsx    Entry point
    ├── routes.tsx  Route table
    ├── api/        REST client, types, Zod schemas
    ├── components/ Shared UI, dialogs, swipe deck, roulette
    ├── config/     Environment validation
    ├── data/       Preset reference locations
    ├── lib/        Session, sockets, realtime sync, drafts, validation
    ├── mocks/      MSW handlers and in-browser mock stores
    ├── pages/      One component per screen
    ├── stores/     Zustand stores: lobby, context, voting, result
    └── test/       Test setup and fixtures
```

## CI/CD and deployment

| Workflow          | Trigger                       | What it does                                                    |
| ----------------- | ----------------------------- | --------------------------------------------------------------- |
| CI                | PRs and pushes, `dev`, `main` | Lint, test and build                                            |
| Epic 4 real stack | PRs, and pushes to `dev`      | Playwright against the real frontend and backend                |
| Deploy staging    | Push to `dev`, or manual      | Builds against the staging API and deploys to `swipeat-staging` |
| Production        | Push to `main`                | Vercel Git integration deploys the `swipeat` project            |

The staging workflow needs these settings in GitHub Actions:

- **Secrets:** `VERCEL_TOKEN`, `VERCEL_ORG_ID`, `VERCEL_STAGING_PROJECT_ID`
- **Variables (optional):** `STAGING_FE_URL` (enables the post-deploy smoke test), `STAGING_API_URL`, `STAGING_ENABLE_EPIC3_VOTING`

`vercel.json` rewrites all paths to `index.html`, so deep links work after a refresh.

## Conventions

- **Mobile first.** Design every screen for a 375 px wide phone; on larger screens the app stays a centered column of at most 480 px.
- **The backend is the authority.** Client-side validation is for feedback only. Switch on the error `code`, never on `message`, and never show raw server text.
- **Mocks match the API.** A mock handler returns the same fields and error codes as the real endpoint.
- **Styling.** Tailwind utilities with the _Mango_ palette from `src/index.css` and the Be Vietnam Pro font. Primary buttons are `bg-brand-500 text-on-brand`; brand-colored text on white uses `text-brand-800` for contrast.

## Contributing

1. Branch from an up-to-date `dev`: `git switch -c feature/<short-name>`.
2. Use Conventional Commits with the Azure Boards work item: `feat(lobby): participant list AB#123`.
3. Run `npm run lint && npm run build && npm test` before pushing.
4. Open a pull request into `dev`. It needs green CI and one approval.
5. Releases are merged from `dev` into `main`.

## Troubleshooting

| Problem                                       | Fix                                                                                              |
| --------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| Blank page or `Invalid environment variables` | Compare `.env` with `.env.example`, then restart Vite.                                           |
| No `[MSW] Mocking enabled.` in the console    | Check `VITE_USE_MOCK=true`, restart and hard-reload. Some private windows block service workers. |
| The flow stops at "deck ready"                | Set `VITE_ENABLE_EPIC3_VOTING=true` and restart Vite.                                            |
| Port 5173 already in use                      | Run `npm run dev -- --port 5174` and set the backend's `FRONTEND_URL` to match.                  |
| CORS error                                    | The backend's `FRONTEND_URL` must equal the browser origin exactly, including port.              |
