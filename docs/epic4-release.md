# Epic 4 implementation and release evidence

Status: **not release accepted**. All implementation PRs and the six real-stack flows are merged and green; contract v1.0 still waits for T20/T27 evidence and staging smoke. This document is a handoff, not a record of a deployment.

## Integration status (2026-11-30)

All Epic 4 implementation PRs are merged to `dev`:

- BE: #54 finalization (E4-T05), #55 auto-finalize, tie draw and Force Finish (E4-T04/T06/T10), #56 criteria copy (E4-T26), #57 concurrency tests (E4-T13), #58 Host rematch exclusion count, #59 contract status v0.3. BE `dev`: `684075082d507c75dfb6956eff0089d358bfeb3c`.
- FE: #53 foundation (AB#137), #54 Force Finish (AB#132), #55 result screens with roulette (AB#138/AB#127), #56 rematch controls (AB#144), #57 round reconciliation (AB#139), #58 Abandon (AB#133), #60 real-stack E2E (AB#148), #62 criteria copy opt-in (E4-T27, AB#145), #63 accessibility pass (E4-T20, AB#147), #52 Epic 3 QA scenarios. #59 was closed as superseded (T17 shipped through #55/#56).
- This document is T22 (AB#149), a handoff, not a deployment record.

## Review slices (completed)

Confirmed Azure IDs: T17 `AB#127`, T18 `AB#139`, T28 `AB#133`, T21 `AB#148`, T22 `AB#149`, T27 `AB#145`, T20 `AB#147`.

## Reproduce validation

Use Node 24, PostgreSQL 15 and the exact integrated BE SHA. Install dependencies with `npm ci` in both repos. Use a new `swipeat_e2e` database, run BE `npm run db:deploy` then `npm run db:seed` once before tests. Never seed/reset staging to run tests.

Start BE on 4000 with `DATABASE_URL` and `FRONTEND_URL=http://localhost:5173`. Build FE with `VITE_API_URL=http://localhost:4000`, `VITE_USE_MOCK=false`, `VITE_ENABLE_EPIC3_VOTING=true`, then preview on 5173. Run:

```sh
npm run lint
npm run typecheck
npm run build
npm test
npx tsc -p tsconfig.playwright.json
npx playwright install chromium
node scripts/wait-e2e-ready.mjs
npx playwright test --project=epic4
npx playwright test --project=epic4 --retries=0
```

The dedicated workflow fails configuration validation unless repository secret `E2E_BE_READ_TOKEN` has BE Contents read access and variable `E2E_BE_REF` is a full 40-character integrated commit SHA. It never substitutes a moving `dev` ref. Every run records actual checked-out FE/BE SHAs and retains reports, masked failure screenshots, sanitized timing/action traces and server logs. For Epic 4, automatic video and DOM/screenshot traces are disabled because they record private choices; this is an explicit deviation from the requested raw failure video. The sanitizer removes trace parameters, network bodies/resources and accessibility failure snapshots before upload; sanitizer failure blocks artifact upload. Existing Epic 2 and Epic 3 projects remain separate; 14–17 voting specs belong to Epic 3.

## Outstanding acceptance gates

- Done: BE #55/#56/#57/#58 and FE #53–#58/#60/#62/#63 are merged with the owners' fixes; the last-ballot retry, copy-previous envelope and Host-outside-roster exclusion count are covered.
- Done: the `epic4` job runs the six real-stack flows plus the zero-retry run against BE `684075082d50` (run 46378271254 on FE `93846a2`, passed).
- Done (automated Chrome + Vitest, simulated API routes for isolated browser states): T20 keyboard (Tab trap/Escape/focus return on Force Finish, Abandon and Rematch dialogs; Skip focus; RoundEndedView 48 px action & `focus-visible`), `prefers-reduced-motion: reduce`, 375 px/1280 px viewport checks with long unbroken venue names (`wrap-anywhere`, non-overlapping roulette container), `Result ready` live region, and T27 criteria-copy opt-in + `CRITERIA_ALREADY_SUBMITTED`.
- Open: live human screen-reader verification (NVDA/VoiceOver), QA E4-V06 report without release-blocking bugs, and FE staging deployment/smoke below. Record the accepted FE/BE full SHAs below. Do not promote the contract to v1.0 before all gates close.

## Browser smoke on staging (2026-12-01)

Room `MGIXE4`, FE `c9b2ed3`, BE staging. The Host used the browser; two guests voted through the API because a browser profile keeps one session per room.

- Round 1: criteria, Generate Master Deck and swiping through the UI. A double click 120 ms apart advanced one card (AB#156). Force Finish dialog shows "2 of 3 would be counted. 1 pending participant would be excluded." and the "small counted group" warning; Escape closes it and focus returns to the trigger. Force Finish gave the result page: "Host finished early", "Counted 2 of 3 votes", "Only submitted votes were counted", focus on the result heading, no horizontal overflow.
- Rematch: the confirmation said "20 places from the last round will be excluded"; the round-2 criteria page showed "Use my previous criteria" off by default, turning it on loaded a draft and Submit stayed manual (AB#145).
- Round 2: all three voted, the last ballot (Host, UI) closed the round: "Everyone voted", "Counted 3 of 3 votes", a different winner than round 1.

Not covered: a real screen-reader pass, a real second browser for the guests, and the roulette path on staging.

## Staging procedure (T22 remains pending)

Staging follows **dev**, with Render BE, Neon PostgreSQL and the existing Vercel workflow. Do not create a `staging` branch. Freeze the accepted pair while smoke testing. Apply existing migrations with `prisma migrate deploy` against staging; do not run `migrate dev`, reset, destructive seed or add a migration for frontend work. Confirm catalog readiness without reseeding.

Verify BE ready first, FE staging API/mock/voting build flags and exact CORS origin. Run three new-room smoke flows: direct result; Force Finish 2/3 with pending WF-06; rematch with no overlap with the previous deck. Refresh real Result and Criteria routes to check SPA routing; an HTTP 200 alone does not establish flow acceptance.

If a blocking flow fails, stop release acceptance, restore compatible application deployments, preserve additive database migrations, and fix forward. Repeat affected smoke flows.

## Evidence to fill after execution

| Evidence                                      | Value                                                                                                                                                                                                                                                                                                          |
| --------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| FE full SHA / deployment                      | `c9b2ed324ee838edbb62bf99d2791ecebb33143a` (dev), deployed to staging by `deploy-staging` run 46574427180 (success)                                                                                                                                                                                            |
| BE full SHA / deployment                      | `684075082d507c75dfb6956eff0089d358bfeb3c`; deployment pending                                                                                                                                                                                                                                                 |
| FE URL                                        | `https://swipeat-staging.vercel.app` — verified in a browser on 2026-12-01; it talks to the BE staging service                                                                                                                                                                                                 |
| BE URL                                        | expected `https://swipeat-be-staging.onrender.com` — deployment not verified                                                                                                                                                                                                                                   |
| CI run and artifacts                          | epic4 run 46378271254 (FE 93846a2): passed                                                                                                                                                                                                                                                                     |
| Six flows / flaky tests / zero-retry run      | six flows passed, zero-retry run passed, no retries needed                                                                                                                                                                                                                                                     |
| Staging direct / Force Finish / rematch smoke | API-level smoke passed on 2026-11-30 (BE #60). Browser smoke on 2026-12-01 passed: Host in the browser, guests through the API (see below)                                                                                                                                                                     |
| Smoke timestamp and QA blockers               | 2026-12-01; QA E4-V06 report (AB#155) and the screen-reader pass are still open                                                                                                                                                                                                                                |
| T20 / T27 evidence                            | Vitest (`CriteriaPage.test.tsx`, `ResultPage.test.tsx`, `TieRoulette.test.tsx`, `RematchControls.test.tsx`) + headless Google Chrome (`375×812` & `1280×800`, keyboard, reduced-motion, long-name wrap, T27 opt-in with simulated API routes) passed; live screen-reader AT & real-stack staging smoke pending |

The `epic4` workflow needs repository secret `E2E_BE_READ_TOKEN` and variable `E2E_BE_REF` (set to the BE dev SHA above on 2026-11-30). Bump `E2E_BE_REF` whenever the integrated BE SHA changes. No staging acceptance is claimed until the smoke flows are executed.

Suggested message for the responsible teammate to send after acceptance: “Epic 4 staging accepted: FE [URL, full SHA], BE [URL, full SHA], CI [run], six E2E flows and zero-retry run [report], direct/Force Finish/rematch smoke [timestamp/results], open blockers [list].” No team message has been sent.
