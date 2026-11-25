# Epic 4 implementation and release evidence

Status: **not release accepted**. The approved plan requires green integration and staging evidence before contract v1.0. This document is a handoff, not a record of a deployment.

## Local implementation base

FE dependency snapshots available locally:

- `origin/dev`: `3a6c753` (Epic 3 integration).
- Foundation: `acd3abe`, result screens: `93e2797`, rematch: `5f035dd`.
- Force Finish: `e5ce9e0`, cherry-picked locally as `4d2077d`; only README/result-observer conflicts reconciled.
- FE task branches: `feature/epic4-round-reconciliation` → `feature/epic4-abandon-voting` → `feature/epic4-tie-roulette` → `feature/epic4-real-stack-e2e` → `feature/epic4-release-evidence` (current integrated checkout).
- BE implementation base is `dev` at `92755c3` (finalization service #54); its contract-only update is on `feature/epic4-contract-release-status`.

These snapshots do **not** prove that the prerequisite PR review fixes have merged. No shared branch was merged, pushed, or deployed.

## Review slices

Review/submit separate PRs in the approved order, each using its actual Azure task ID:

1. T18: route-owned `useRoundResult`, result REST pair/version verification, `round-reconciliation`, voting store/observer/submission/lease integration, WF-06 and regression tests.
2. T28: `AbandonVotingControls`, Host block integration and confirmation/recovery tests.
3. T17: `TieRoulette`, result presentation/rematch gating and wheel tests.
4. T21: Epic 4 Playwright project, six real-stack scenarios, pinned CI workflow and readiness helper.
5. T22: contract status corrections and this release/evidence handoff. Promote to v1.0 only after all gates below.

Confirmed Azure IDs: T17 `AB#127`, T18 `AB#139`, T28 `AB#133`, T21 `AB#148`, T22 `AB#149`. Task branches are stacked in the approved order; they are local review changes, not merged PRs. Review each task against its preceding branch. After the dependency owners merge their reviewed fixes, rebase onto the integrated `dev` and submit/merge tasks sequentially; do not open the top stacked branch as one large PR against `dev`.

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

- BE #55 last-ballot retry: exactly one 201, one 200 ALREADY_ACCEPTED, one ballot and one result; #56 agreed criteria-copy envelope; #57 reviewed concurrency regressions and green CI.
- FE #53 copy envelope; #54 Force Finish; #55 result screens; #56 roulette rematch/excluded count for Host outside roster must be merged with the owners' fixes.
- Bảo supplies T20 accessibility and T27 criteria-copy evidence; QA has no release-blocking bugs.
- Lint, build, typecheck, Vitest and six real-stack E2E flows pass, including a zero-retry acceptance run. Keyboard, reduced-motion, 375 px/desktop and long-name checks pass.
- Record the actual accepted FE/BE full SHAs and CI run below. Do not close T21 on authored tests alone.

## Staging procedure (T22 remains pending)

Staging follows **dev**, with Render BE, Neon PostgreSQL and the existing Vercel workflow. Do not create a `staging` branch. Freeze the accepted pair while smoke testing. Apply existing migrations with `prisma migrate deploy` against staging; do not run `migrate dev`, reset, destructive seed or add a migration for frontend work. Confirm catalog readiness without reseeding.

Verify BE ready first, FE staging API/mock/voting build flags and exact CORS origin. Run three new-room smoke flows: direct result; Force Finish 2/3 with pending WF-06; rematch with no overlap with the previous deck. Refresh real Result and Criteria routes to check SPA routing; an HTTP 200 alone does not establish flow acceptance.

If a blocking flow fails, stop release acceptance, restore compatible application deployments, preserve additive database migrations, and fix forward. Repeat affected smoke flows.

## Evidence to fill after execution

| Evidence                                      | Value                                                                        |
| --------------------------------------------- | ---------------------------------------------------------------------------- |
| FE full SHA / deployment                      | pending                                                                      |
| BE full SHA / deployment                      | pending                                                                      |
| FE URL                                        | expected `https://swipeat-staging.vercel.app` — deployment not verified      |
| BE URL                                        | expected `https://swipeat-be-staging.onrender.com` — deployment not verified |
| CI run and artifacts                          | pending                                                                      |
| Six flows / flaky tests / zero-retry run      | not executed in this workspace                                               |
| Staging direct / Force Finish / rematch smoke | not executed                                                                 |
| Smoke timestamp and QA blockers               | pending                                                                      |
| T20 / T27 evidence                            | pending                                                                      |

Local validation on 2026-11-25 after the CI regression fix uses the actual lockfile dependencies installed with `npm ci` and **Node 24.22.3**:

- `npm run lint`: passed (one non-blocking Fast Refresh warning for the exported roulette geometry helper).
- `npm run build`: passed, including semantic TypeScript checks (Vite reports its existing bundle-size warning).
- `npx tsc -p tsconfig.playwright.json`: passed.
- T18 branch: `npm test -- --maxWorkers=2`: **69 files / 1,198 tests passed**.
- Integrated FE branch: the same command: **71 files / 1,216 tests passed**.
- Existing wheel-geometry and artifact-sanitizer checks also passed.

The latest collected GitHub runs before this fix had already passed lint, build and browser typechecking, but failed at Vitest. The fix aligns mock context/result/voting round IDs, preserves the DECK_READY handoff, limits the Lobby observer to relevant result phases, retains the route's session between renders, and scopes draft cleanup. Submitted route tests now provide matching result/context/own-ballot REST snapshots and verify the accepted-ballot and cancellation flows.

These are **local validation results**, not a claim that the newly updated PRs have passed CI. Push the task branches and verify the new GitHub runs. No force push is required.

The latest E2E logs for PRs #60/#61 stop at configuration validation: repository secret `E2E_BE_READ_TOKEN` is missing and repository variable `E2E_BE_REF` is empty. Configure a token with BE Contents read access and a full integrated BE commit SHA, then rerun E2E. No six-flow, zero-retry or staging acceptance is claimed until those runs actually pass.

Suggested message for the responsible teammate to send after acceptance: “Epic 4 staging accepted: FE [URL, full SHA], BE [URL, full SHA], CI [run], six E2E flows and zero-retry run [report], direct/Force Finish/rematch smoke [timestamp/results], open blockers [list].” No team message has been sent.
