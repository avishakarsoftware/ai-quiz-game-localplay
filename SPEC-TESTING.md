# SPEC-TESTING — the test architecture, and what is safe to run against production

Status: **Active test architecture (source reconciled 2026-10-10; historical release counts preserved).** Owner: Avi.
Goal: Avi can run one command against **prod** at any time and get a trustworthy regression report.

## December 23 mixed-client media and upgrade checks

Run `node scripts/photo-clue-check.mjs --loopback` from `frontend` with
a new build in `dist` and the retained gamma tree on a disposable backend
at 127.0.0.1 port 9151. Configure the fake uploader at `/fake-upload`,
the loopback origin as media base and `local` as the prefix. The browser
simulates storage only in this mode. The separate `--gamma-upload` option
creates a real standalone gamma test room and three synthetic uploads, with
the normal test wallet and game-history effects. Use it only for an approved
gamma test. No other remote origin is selectable. The host, two players and
spectator use the retained client. The third player previews the fresh
entry script and chunks in one browser context. The script refuses a changed
gamma entry and checks the media signing response for the gamma prefix.

For a local web upgrade rehearsal, run `scripts/stage-client-upgrade.py`
with Python 3, a verified prior directory, the fresh dist directory, a new
output directory and `--prior-sha256` from the independent inventory. Only
the serving index may be replaced. Save its predecessor outside the public
tree and preserve all prior files and chunks. Reject unexpected collisions
or changes to stable files. Keep the original serving artifact for rollback.
A cached or installed program can keep executing until navigation or update.
Check the old and new entry generations and client caches separately.

## December 23 gamma client qualification

For retained clients, use the actual client bytes with a disposable backend
and a loopback-only simulated uploader. The Photo Clue case in
`frontend/e2e/foundation-games-live.spec.ts` selects a PNG, guesses and
reveals. In the compatibility run only API/socket destinations and the
storage transport are redirected. Never edit the socket frames or enable
live billing to make the test pass. A browser file picker does not certify a
physical camera or the IONOS service. Run `backend/tests/test_photo_clue_media.py`
to check first-finalize delivery, owner isolation, proof expiry, single use,
cache eviction, signing-key changes and rejection of downgrade attempts.

From `frontend`, build and serve the output with Vite preview on loopback.
Set `PLAYWRIGHT_BASE_URL` to that HTTP listener and run
`npm run test:managed-recovery`. The recovery and persistence suites are
separate from the normal live suite. Supply `MANAGED_LEGACY_STATIC_DIR`
with the pinned baseline index and `assets/index-Dt1Fgoy2.js` to include
the historical cases. Report skips if those bytes are unavailable. Browser
mocks block service workers. Run `e2e/host-app-service-worker.mock.mjs`
separately against the built index with its verified SHA-256. Check a real
local cancellation as well as reload, durable seat selection, storage
failures and terminal return. See the [gamma results](GAMMA-RELEASE-2026-12-23.md).

## December 23 production-candidate qualification

[The December evidence ledger](RELEASE-EVIDENCE-2026-12.md) records the exact
source/image and overlapping selections. The normal broad backend lane uses
isolated SQLite; the opted-in PostgREST lane uses only named disposable local
containers. The explicit network-none ownership fixture proves both prefixes,
nullable-column upgrade, old writers, rollback and unrelated sentinel/ACL
preservation. Missing hosted migration-frontier evidence is still a release gate.

`test_revelry_production_compatibility.py` checks legacy bearer-only service
requests while preserving authoring/explicit-party guards and adapter failure
propagation. `test_revelry_production_consumer_pair.py` additionally executes
hash-pinned selected `e8b97eca` source with synthetic transport/storage when
`REVELRY_PRODUCTION_CONSUMER_FIXTURE_DIR` names the independently prepared local
fixture. Its three default skips do not certify the production pair. The test
characterizes the receiver's preclaim/duplicate failure, not a fix or full-app pass.

Keep current frontend source tests/build, exact retained serving bytes, physical
clients and hosted qualification separate. The qualification builder checks all
packaged source and 46 static hashes and never deploys/publishes. A new candidate
requires fresh gamma acceptance; health/static delivery does not attest VM code.
No gamma database backup, shared login or hosted SQL is needed for these local
checks. Production recovery prerequisites remain in the preparation packet.

## Local source reconciliation — October 10, 2026

This document mixes active test contracts, built runners and dated measurements. The source
review below establishes local behavior only; the October production preparation and August
counts remain evidence from those dates and are not results of a new live run.

- Backend pytest isolation fixtures run after module imports. Set `DB_BACKEND=sqlite`,
  `LOCALPLAY_ENV=local`, a private `DB_DIR`, and empty Supabase credentials before collection;
  `SQLITE_DB_PATH` alone is not the current adapter's path setting. Room fixtures disable/redirect
  snapshots. Real Postgres/PostgREST suites use their explicit disposable parity variables.
- `make test` excludes `test_e2e.py` and `test_websocket_integration.py`; CI's broad unit step
  excludes only `test_e2e.py`, then runs that file serially. `frontend/package.json` is the current
  runner inventory; scope counts/examples below are dated rather than fixed catalog totals.
- `scripts/regression.py` is the built prod runner. There is no `--deep`-only npm parser:
  `npm run test:prod -- --deep` forwards the argument to Python. Default prod checks create a
  synthetic wallet/referral if enabled and are read-mostly; any stateful deployed run still needs
  the task's explicit operational authorization and owned-fixture cleanup.
- `scripts/smoke-remote.py` is stateful (generation and gameplay), not a pure read-only probe.
  Review its budget and cleanup before live use. Browser matrices/token issuance do not prove
  every player/watch launch, camera, installed-native return, consumer callback or large-library deadline.
- `test_room_snapshot.py` includes malformed-metadata recovery isolation and private-file checks;
  `test_account_deletion.py` covers owned quiz/media metadata deletion and transaction rollback.
  `test_account_content_deletion_migration.py` qualifies both prefix RPCs and their ACLs. Real
  PostgREST equivalents require the disposable local stack; a skipped suite is not database evidence.
- Script syntax, generated SQL equality and focused unit tests can be verified locally. Tests needing
  TCP listener bind, local servers or Docker may require sandbox access; report an environment denial
  separately from an assertion failure and never silently relabel such checks as passed.

### October 10 local qualification evidence

The working-tree reconciliation on baseline `3a6af36b` passed 227 focused SQLite integration,
ownership, snapshot, account-deletion and deploy-script tests (six database-required cases
skipped in that SQLite run). A separate fresh owned loopback PostgreSQL 16 / PostgREST 12.2.3
run passed all 130 migration/parity/Supabase persistence, economy, catalog and concurrency tests,
with no skips. A later snapshot rerun passed 24 cases including overflowing numeric timestamps.
The editor suite passed 11 tests and `npx tsc -b` passed. These counts describe
those scoped local runs; they are not new CI, deployed browser, native-device or hosted-DB evidence.

The final reconciled working tree passed **1,716 broad backend tests** (82 optional/legacy skips),
**538 frontend tests across 79 files**, and **78 local Chromium catalog/play/podium checks**
(one real-camera Photo Clue skip). Backend collection explicitly used isolated SQLite; the
database-required cases were qualified in the separate **130-test disposable PostgreSQL/PostgREST**
run above. The production frontend build, deploy-script shell syntax, and `git diff --check` passed.
`test_e2e.py` passed all **21 cases in 25 independent serial process runs**; three capture-enabled
`test_ws_flow.py` + `test_e2e.py` runs each passed **57 cases**. Overlapping suite counts are not additive.

The final frontend command was `npm test -- --run --maxWorkers=4`, running alone. An earlier run
concurrent with the build and four browser workers hit eight existing five-second wall-clock
timeouts; the affected 28 tests and full isolated rerun passed without changing timeouts or source.
This is local bounded-worker evidence. Current CI, real IONOS camera upload, installed-native,
hosted migrations, payment-provider configuration, and Revelry live acceptance remain separate gates.
The complete final check ledger is in `SPEC.md` under Specification Reconciliation — 2026-10-10.

## 0. What already exists (this is not greenfield)

The subsequent paired Revelry repair is qualified separately in
[SPEC-REVELRY-CONTRACT-REPAIR.md](SPEC-REVELRY-CONTRACT-REPAIR.md): **1,765 broad
backend passes / 120 skips**, **142 real disposable PostgreSQL/PostgREST passes**,
**225 offline Revelry backend passes**, LocalPlay **548** and Revelry **2,357**
frontend passes, both production builds, and **78 local browser passes / 1 camera
waiver**. Actual caller/callee checks cover permissions, party ownership and closed
check-in starts. The updated hosted gamma harness was discovered only. These
overlapping checks are not additive and do not qualify deployment, shared schema
application, atomic admission, native devices or actual hosted callback retry.

- **Backend**: pytest coverage across engines, endpoints, socket flows, Supabase parity, money rails,
  and room lifecycle recovery.
- **Frontend**: vitest coverage for core components/utilities plus Playwright behavioral and visual
  suites.
- **Playwright**: 29 specs in `frontend/e2e/`, incl. a live harness (`liveGameHarness.ts`),
  gamma-live game specs, `preprod-live-regression`, store screenshots, legal pages.
- **Remote smoke**: `scripts/smoke-remote.py` — narrow and stateful (one quiz + idempotency); use owned synthetic actors and review teardown before live execution.

The July 2026 catalog coverage gap is now covered by `all-games.spec.ts`, which enumerates the
deployed catalog and drives every enabled game. `podium-continuation.spec.ts` additionally checks
replay, game switching, and host-app behavior. Both suites run in the required CI browser job.

### Disposable local stack contract

`e2e-local-stack.sh` and `visual-regression.sh` must explicitly pin `DB_BACKEND=sqlite`,
`LOCALPLAY_ENV=local`, and empty Supabase credentials before importing backend configuration.
An inherited shell or `backend/.env` must never redirect browser tests to deployed persistence.
The database and room-snapshot directories are unique to each run and deleted on exit. An
inherited `ROOM_SNAPSHOT_DIR` must never restore or mutate another local stack's rooms.

Occupied ports cause startup to fail without stopping any existing process. Cleanup terminates
only the two server PIDs created by that run. Vite is exec'd directly through Node so its recorded
PID belongs to the server. Port overrides are `E2E_BACKEND_PORT` / `E2E_FRONTEND_PORT` and
`VISUAL_BACKEND_PORT` / `VISUAL_FRONTEND_PORT`. `test_local_stack_safety.py` verifies that a real
TCP listener remains usable after either script refuses an occupied port.

Type checking must use `tsc -b` (the root tsconfig contains references and no files). Both
`make lint` and the production build walk all referenced projects.

Both raw Postgres parity and the PostgREST harness must validate the effective libpq target
before connecting or applying SQL. Parse DSNs with psycopg's connection-info parser so URI
query overrides, keyword DSNs, and multiple hosts cannot bypass the local-target check. Reject
service-based routing, unsafe inherited host/hostaddr defaults, and missing hosts. The
`test_postgres_target_safety.py` no-network suite runs in the Postgres CI job.

`scripts/parity-stack.sh` creates the Supabase roles and their public-schema default
privileges **before** applying both `games-schema.sql` and `games-gamma-schema.sql`.
PostgREST starts only after both schemas apply without SQL errors. A blanket grant
after schema installation is forbidden in this fixture: it would undo the explicit
service-only RPCs, non-callable trigger helpers and restricted clock tombstone ACLs.
Ordinary service-role content/session CRUD remains available; tombstones grant only
SELECT, INSERT and UPDATE to that role, and no access to PUBLIC/anon/authenticated.
The raw REST clock suite checks the actual ACLs and rejects service-role tombstone
DELETE and client-role reads/RPC calls, including after account migration reinstallation.

The fixture's admin connection resets both exact app prefixes and their opaque
tombstones between tests. The restricted tombstones do not grant runtime TRUNCATE.
Parallel local runs can choose unique `PARITY_PG_NAME` / `PARITY_REST_NAME` and unused
`PARITY_PG_PORT` / `PARITY_REST_PORT`. Use the same overrides for `up`, `env` and `down`,
and never replace another actor's containers. These are disposable local fixture
settings, not changes to application schemas or hosted privileges.

The browser E2E job uses `ubuntu-24.04`, which is supported by the locked
Playwright 1.60.0 browser installer. `ubuntu-latest` selected Ubuntu 26.04 in
CI run `46088846766` and failed before the behavioral tests could start. Upgrade
the runner only together with a qualified Playwright/browser version.

The November 27 follow-up to CI run `46088846766` corrects six gamma
`403/42501` failures in the broad Supabase coverage pass: the earlier fixture
installed only the production prefix and later-created gamma tables lacked
ordinary service-role CRUD grants. On a fresh owned PostgreSQL 16 / PostgREST
12.2.3 stack, the clock/permission suite passed **17** before the account migration
fixture ran, then **25** with migration reinstallation first. The exact broad CI
coverage target (`tests/`, excluding `test_e2e.py`) passed **1,888**, skipped **27**
opt-in cases, and measured **84%** Supabase-layer coverage locally on Python
3.14.2. The run used a sanitized environment and disabled dotenv; randomized
ordering, assertions and timeouts were unchanged. Existing resource warnings
remained visible. These checks overlap and do not qualify hosted gamma, shared
project restoration or optional SQL suites. Both owned containers were removed
after ID verification. Hosted CI separately qualifies the supported browser runner.

### Ownership refusal regression contract

Quiz-pack save tests cover both adapter preflight refusal and a missed-preflight atomic RPC
collision, with owner content unchanged and HTTP 404. Missing grants, outages, malformed database
errors and generic errors must remain server failures. Explicit-ID creation and same-owner
deleted-pack restoration remain supported. The HTTP MockTransport and real disposable
PostgREST tests cover the same boundary; hosted production tests use owned QA pack IDs only.

### October production preparation evidence

The dated [release evidence](RELEASE-EVIDENCE-2026-10.md) separates source qualification from
actual live deployment. Fresh exact-source `dfcb266e` CI (all five jobs) and 64 gamma API checks passed. The narrow
ownership follow-up also passes 40 focused and 1,617 isolated unit/API cases; 73 database-dependent
local skips are exercised by the separate real Postgres/PostgREST CI jobs. Full and focused
backups of both shared projects passed offline restore; the exact LocalPlay production fragments
and verification preserve all 465 restored tables' contents and change only two RPCs. The current
candidate's real gamma restart drill verifies lobby seats, answered flags, exact score, organizer/
player token recovery, invalid-token refusal, unchanged pre/post balance and grace usage, and
owned-room cleanup. First-party grace makes a nominal cost comparison insufficient; capture the
actual balance immediately before and after restart instead. One transient external handshake
failure is retained in evidence; retries must not conceal persistent service errors.

Revelry's isolated gamma/prod baseline suites pass 2,904/2,700 tests with one/three skips and 241
deselected integration tests respectively; independent focused 111-test suites overlap those
counts. These do not replace live large-library timing, callback and mixed-client qualification.

## 1. The layers

| Layer | Runs where | Speed | Owns |
|---|---|---|---|
| **L1 unit** | local, CI | ms | Engine rules, pure functions, component behaviour |
| **L2 integration** | local, CI | s | HTTP endpoints, socket flows, DB parity |
| **L3 e2e (local)** | local dev server | ~min | Real browser, real WebSocket, one process |
| **L4 live (gamma)** | deployed gamma | ~min | The same flows against real infra + Postgres |
| **L5 prod regression** | deployed prod | ~min | **Read-mostly**. Is prod healthy and correct *right now* |
| **L6 visual** | local or gamma | ~min | Screenshot diffs; catches layout/theme regressions |
| **L7 load smoke** | local, gamma, approved prod | min | Bounded many-room/many-socket cleanup probe |
| **L8 Revelry pre-prod live** | gamma only | min | Host-app launch, lobby reconnect, and route contracts |

**Rule: a failure must be attributable.** Compare the deployed source/image, frontend bundle,
configuration, database prefix, and external Revelry version before attributing an L5/L4
difference. A gamma pass alone does not distinguish production configuration, data, an older
runtime, or a production-only code path. Keep shared assertions structurally identical and
document environment-specific expectations.

## 2. The production-safety contract — read this before writing any L5 test

Prod is a live storefront in 177 countries. These rules are **not negotiable**, and a test that
breaks one is a defect regardless of what it verifies.

**Allowed on prod**
- `GET` on public endpoints (`/health`, `/catalog`, `/config/public`, legal pages).
- Creating a **fresh synthetic wallet** per run via a random UUID device id.
- Creating rooms and playing games **as that synthetic wallet only**.
- Unauthenticated probes of protected endpoints to assert they *reject* (401/403/400).
- During an explicitly authorized promotion smoke, operating a designated QA Revelry party as
  its authorized synthetic host and guests. Record the party and session IDs before mutation;
  a shared customer party is never a test fixture.

**Forbidden on prod**
- Any real purchase. Never drive Stripe checkout to completion, never call an IAP flow.
  Payment verification is limited to asserting the rails *reject* bad input
  (`/webhook/stripe` → 400, `/webhook/revenuecat` → 401).
- Touching any wallet, room, or user not created by this run.
- `DELETE /account` on anything but a wallet the run just created.
- Admin endpoints, config mutation, migrations.
- Leaving a room running. Cancel or end every run-owned room and verify it is gone. A cleanup
  failure must be reported with its room/session IDs and assigned for recovery; TTL is a fallback,
  not a passing cleanup assertion.

**Budget awareness.** Read effective `COST_ROOM`, signup/daily grants and party-grace configuration before the run. Room cost is charged on successful `START_GAME`, not `/room/create`; first-party grace can waive a debit. Historical 10-spark rooms with 20–30 initial sparks fund roughly 2–3 paid starts, but that arithmetic is not a fixed current entitlement. An L5 suite that
creates a room per game would run dry and report false failures. Either mint a fresh device id per
game or assert the spark-exhaustion path deliberately — never accidentally.

**Traceability.** Every synthetic actor must be identifiable so real analytics and support can
distinguish it: nicknames prefixed `QA-`, device ids logged in the report. If a synthetic room is
ever seen by a real user, we must be able to explain it.

## 3. The prod regression report

One command, human-readable output, non-zero exit on failure:

```bash
npm run test:prod            # read-mostly, safe any time
npm run test:prod -- --deep  # also plays games as a synthetic wallet
```

Report shape — grouped, with an explicit verdict per line so a glance is enough:

```
REVELRY GAMES · PROD REGRESSION · 2026-07-28 01:42 UTC
target: https://gamesapi.revelryapp.me   commit: b0c1fc03

INFRA            5/5   health 200 · SPA served · legal pages · CDN · TLS
CATALOG         38/38  all games present, rules resolvable
ECONOMY          6/6   wallet create · signup bonus · room debit · idempotent retry
PAYMENT RAILS    2/2   stripe 400 (keys live) · revenuecat 401 (secret set)
SECURITY         4/4   ad-reward 403 · admin 401 · organizer token required · CORS
GAMES (deep)    38/38  every catalog game reached its first playable screen
FLAGS            4/4   gifting=false achievements=false referral=true ads=false

VERDICT: PASS (59 checks, 0 failed, 41s)
```

**The `GAMES (deep)` line is the valuable one.** "Every game reaches its first playable screen"
is the single assertion that would have caught the occasion-bingo breakage, the `odd_one_out`
collision, and the Impostor room-create rejection — all three shipped tonight and all three were
invisible to unit tests.

### Built: `scripts/regression.py` (2026-08-04)

```bash
make test-prod            # or: cd frontend && npm run test:prod
make test-prod-deep       # adds the catalog sweep + one real playthrough
.venv/bin/python scripts/regression.py --target gamma --deep --verbose
.venv/bin/python scripts/regression.py --target prod --deep --games impostor,quiz --no-play
```

Two deliberate deviations from the sketch above, both about not lying in the report:

- **`GAMES (deep)` sweeps all 38 entries but starts only one game.** `/room/create` is free — the
  `COST_ROOM` debit lands on `START_GAME` — so per game it asserts *room create → organizer lobby
  reachable → minimum-player gate refuses to start (before charging) → `CANCEL_GAME` and the room
  is verified gone*. Starting all 38 would burn ~380 sparks across ~14 minted wallets and hold 38
  rooms against the shared `MAX_ROOMS=50` cap; the gate already proves the engine was constructed
  and the room is live. `--play <id>` starts one game for real (default `quiz`: two `QA-*` players
  join, first `QUESTION` broadcast asserted, spark debit asserted) on its own fresh wallet.
- **WARN is a distinct verdict from FAIL.** Cert renewal windows, an expired promo still advertised
  in `/config/public`, and drift in files nothing currently links to are reported but do not fail
  the run, so "is prod healthy right now" stays a yes/no question.

## 4. Layer-by-layer requirements

**L1/L2 (backend + vitest)** — keep as is; fill gaps found by the coverage guard in §5.

**L3/L4 (Playwright)** — one canonical "play every game" spec, parameterised over the catalog
rather than hand-listing games, so a new game is covered the moment it ships. Per game, assert:
1. A room can be created for it.
2. Its first playable screen renders (not an error, not a blank).
3. Its minimum-player gate behaves.
4. Rules metadata resolves.

**BUILT (2026-08-04): `frontend/e2e/all-games.spec.ts`.** Two tests per catalog game —
`catalog · <id>` (rules payload well-formed, picker tile present, Rules modal renders the catalog's
own title) and `play · <id>` (room created, min-player gate refuses Start below the minimum, first
playable screen renders). The game list comes from `GET /catalog` via top-level await, so there is
no hardcoded catalog anywhere in the spec — the guard in §5 fails if one appears.

    npm run test:e2e:all-games         # L3, backend :9100 + vite :9200
    npm run test:e2e:all-games:gamma   # L4

Per-game exceptions (prepared content, settle timings, waivers) live in `frontend/e2e/game-coverage.json`,
which is an exception list, never a catalog. **Do not point this suite at prod** — it creates a room
per game; §2/§3 own the prod path. The gamma script deliberately runs with lower parallelism than
local (`--workers=2` as of 2026-08-20): L4 is the deployed behavior check, while L7 is the deliberate
many-room/many-socket concurrency probe. If an L4 full run fails but an isolated `--grep` rerun passes,
treat it as a live-suite stability signal and inspect logs before changing product code.

Two things this suite had to learn the hard way, both worth knowing before touching it:
- **Rooms must be handed back.** `MAX_ROOMS` is 50 and `ROOM_TTL_SECONDS` is 1800, so a 38-game run
  leaves 38 rooms squatting and the next run reports 429 for two thirds of the catalog. There is no
  REST endpoint for it, so teardown speaks the organizer socket: `AUTH` then `CANCEL_GAME`.
- **Standalone rooms can be reused across games.** `RESET_ROOM` deliberately keeps the same room
  code so standalone guests do not need a fresh link. Revelry-managed rooms reject this operation
  before mutation: their authenticated hub creates a fresh LocalPlay/Revelry session, preserving
  the completed session's results. A bounded standalone socket scenario now
  pins that players sitting on the previous podium receive `ROOM_RESET`, move back to the lobby, and
  count as connected players for the next `START_GAME`, including the Bingo/Housie-family saved
  content path that emits `BINGO_SYNC` after start.
- **Local runs need their own `DB_DIR`.** With a shared `backend/data/`, a concurrent `pytest` run
  reset wallets mid-suite and four games failed with "insufficient balance" on wallets that had been
  created seconds earlier with the full signup bonus. Same symptom as a real economy bug, entirely
  an artefact of the shared file.

**L5 (prod)** — §2 and §3.

**L6 (visual)** — Playwright screenshot diffing. Mask volatile regions (room codes, timers, spark
balances) or every run diffs. Snapshots live beside the spec. **Built — see §7 for the suite, what
it masks, and how to review and accept a diff.**

**L7 (load smoke)** — bounded capacity smoke, not a soak test. `scripts/load-room-smoke.py` creates
N disposable `two_truths` rooms, connects one organizer plus M `QA-*` players per room over real
WebSockets with a browser-like `Origin`, holds briefly, then cancels every room through the organizer
socket. It spends no sparks because rooms are never started, and it must leave zero live rooms from
the run. Use it to answer "can this target accept a burst of live lobbies and clean them up?" Add
`--reconnect-check` when the change touches lobby-seat preservation, mobile sleep/reopen behavior, or
session-token reconnect; the harness then closes one player per room, reconnects with the issued
session token, and requires a lobby `RECONNECTED` sync before cleanup. The product/runtime contract
behind this harness lives in `SPEC-ROOM-LIFECYCLE-RELIABILITY.md`; update that spec whenever lobby
seats, reset, reconnect grace, or cleanup semantics change.

**L8 (Revelry pre-prod live)** — stateful gamma-only host-app contract checks in
`frontend/e2e/revelry-preprod-live.spec.ts`. The suite verifies the searchable Revelry hub catalog,
starts every launchable Revelry game through the integration API, mints organizer/player/watch
launch tokens, opens organizer pages, and includes a lobby-lull regression where a Revelry-launched player joins, disconnects,
reconnects with the issued session token, and the organizer can still start the same room. Run with
`PREPROD_REVELRY=1` and a freshly minted gamma party-games URL; never point this suite at prod.
Token issuance is not browser verification of every player/watch role for every game. The real
embedded workflows in `revelry-gamma-flow.spec.ts` supply separate completion, callback, results,
authenticated hub-return, fresh-session continuation, and media-upload evidence. The matrix creates
prepared content and replaces active sessions; its pass alone does not establish full fixture cleanup.

```bash
# Local, with the isolated stack wrapper. The wrapper owns ports 9100/9200 and a temp DB.
./scripts/e2e-local-stack.sh ../backend/venv/bin/python ../scripts/load-room-smoke.py \
  --api http://127.0.0.1:9100 --rooms 8 --players 3 --concurrency 4 --dwell 1

# Gamma, after deploys that touch room creation, WebSockets, lobby/reconnect, or room cleanup.
backend/venv/bin/python scripts/load-room-smoke.py \
  --target gamma --rooms 12 --players 4 --concurrency 4 --dwell 2

backend/venv/bin/python scripts/load-room-smoke.py \
  --target gamma --rooms 4 --players 3 --concurrency 2 --dwell 1 --reconnect-check

# Prod only with explicit approval and modest numbers; it creates live, disposable lobbies.
backend/venv/bin/python scripts/load-room-smoke.py \
  --target prod --rooms 4 --players 2 --concurrency 2 --dwell 1
```

Backend guard added 2026-08-20: `backend/tests/test_socket_scenarios.py` pins that `MAX_ROOMS`
fails closed and that a host-cancelled room immediately frees capacity.

## 5. Guard: coverage cannot silently regress

A test that fails when a catalog game has **no** e2e coverage. This is what makes the suite
self-maintaining: adding a game without a test breaks the build rather than quietly shipping
untested. Allow an explicit, commented waiver list for genuinely untestable cases (e.g. anything
needing a real camera) — a waiver is a decision, an omission is an accident.

**BUILT (2026-08-04): `backend/tests/test_e2e_game_coverage.py`.** pytest, not vitest, because the
catalog is backend-authoritative: `game_catalog.py` is the source and `frontend/src/gameModes.ts` is
a mirror, so a vitest guard reading the mirror would be blind to exactly the drift that shipped the
occasion bingos broken. pytest imports `GAME_CATALOG` in-process and runs in the same commit that
adds a game.

Since the Playwright suite covers every game automatically, "no coverage" cannot mean "no test was
written" — it means **not drivable**. So the guard checks drivability preconditions per game and
requires a waiver for anything that fails one:

| Check | Catches |
|---|---|
| `game_type ∈ SUPPORTED_ROOM_GAME_TYPES` | variant ids that no room can be created for |
| rules payload has title/summary/sections/min-players | the `catalog · <id>` leg silently having nothing to assert |
| a `GameModeConfig` exists in `gameModes.ts` | the occasion-bingo failure: in the catalog, absent from the picker |
| `players.min ≤ max_players` (8) | a game the suite cannot field enough players for |
| `interaction ∈ {default, pass_and_play}` | a NEW interaction model the suite has never been taught |
| no catalog id appears as a literal in the spec | someone "fixing" a new game by hardcoding it |
| waivers are non-stale, reasoned, and carry `revisit_when` | permanent-by-accident waivers |

One waiver today: `photo_clue` play-through (real camera). Its catalog leg and room creation still run.

## 6. Known constraints, honestly

- **`test_e2e.py::TestExportImportE2E::test_generate_export_import_play` is a pre-existing flake.**
  Don't bisect a flaky test one run per step; that produced a confidently wrong answer once already.
- **TestClient websockets need `socket_manager.allowed_origins = []`** and the route is
  `/ws/{code}/{client_id}?organizer=true` + an `AUTH` message.
- **`receive_json()` blocks forever** on a missing broadcast — always use
  `tests/ws_test_utils.recv_until`.
- **`npx tsc --noEmit` checks NOTHING** — the root tsconfig is `files: []` + references. Use
  `npm run build` or `npx tsc -b --force` so app, tooling and e2e/test projects all run.
- **Gamma has no Stripe keys**, so `/webhook/stripe` is 503 there and 400 on prod. An L4/L5 shared
  assertion must account for that difference.
- **Photo games can't be fully automated** (real camera). Waiver, documented.
- **`test.use({ reducedMotion: 'reduce' })` does not reach the `page` fixture** on Playwright 1.60
  (verified: `matchMedia` still reports no-preference). `page.emulateMedia()` and
  `browser.newContext({ reducedMotion })` both work. This silently left the podium fireworks canvas
  running under the visual suite, sprinkling ~1,500 random pixels into a "stable" baseline.
- **Playwright's default screenshot `threshold` (0.2) is too loose to notice a theme change.**
  With it, moving the Velvet accent from `#FF2E7A` to `#FF3E6A` diffed *nothing* across 18
  baselines. The visual suite pins `threshold: 0.02`.
- **Tailwind *layout* utility classes are not compiled** (no `@tailwindcss/vite`/postcss plugin), in
  dev *and* in the shipped build: `flex`, `flex-col`, `min-h-dvh` etc. resolve to nothing, so layout
  comes from the hand-written CSS in `src/index.css`. Screenshots therefore look "wrong" in places
  (e.g. the question countdown sits under the Q-counter instead of beside it) — that is the app as it
  actually ships, and the baselines record it deliberately. Enabling the plugin diffs 8 of 10 tests;
  it was tried and reverted. The *colour* classes (`text-[--text-tertiary]` &c.) **are** live as of
  2026-08-04 via hand-written shims — see §8a.

## 7. L6 visual regression — running it, and reviewing a diff

**Suite**: `frontend/e2e/visual-regression.spec.ts` · baselines in
`frontend/e2e/visual-regression.spec.ts-snapshots/` · capture-time CSS in
`frontend/e2e/visual-stabilize.css` · runner `scripts/visual-regression.sh`.

```bash
cd frontend
npm run test:e2e:visual            # compare against committed baselines
npm run test:e2e:visual:update     # accept new baselines (only after reviewing the diff)
npm run test:e2e:visual -- --project chromium-desktop   # extra args pass through to playwright
```

The runner owns its own stack — a throwaway backend on **:9310** with a temp SQLite dir, and a vite
dev server on **:5199** — so it can neither touch your dev database nor collide with `make dev`
(9100/9200). **Never point this at gamma or prod**: they generate quiz text with an LLM, so no
question screen there can be a stable baseline.

9 surfaces × 2 viewports (`chromium-desktop` 1440×1000, `chromium-mobile` Pixel 5) = 18 baselines:
catalog, TV launcher (play-now + all-games), Get Sparks paywall, settings drawer, lobby with QR,
organizer question, player question, podium.

**What is masked, and why it is deliberately small.** A mask is a hole in coverage, so volatile
content is *pinned* wherever it can be and masked only when it genuinely cannot: room code, the
join URL that contains it, the join QR, countdown timers, the spark balance, podium scores (speed-
weighted), and Google's remotely-drawn sign-in button (its script is blocked, so a run needs no
third-party network). Everything else is made deterministic instead — sequential joins for a stable
roster, seeded `Math.random` for avatars, an answer plan whose *ranking* cannot depend on speed, and
`reducedMotion` so canvas effects never run. Masked boxes whose text width varies get their width
pinned by `visual-stabilize.css`, otherwise the diff just moves to the edge of the pink rectangle.

**Measured noise floor: 0 pixels.** Two consecutive runs are byte-identical on every surface, so the
suite runs with `maxDiffPixels: 250` and `threshold: 0.02`.

### Reviewing a failure

1. Read *which* surface failed. The test name tells you the screen and the project tells you the
   viewport.
2. Open the report and look at the three images side by side:
   ```bash
   cd frontend && npx playwright show-report
   ```
   Artifacts also land in `frontend/test-results-visual/<test>/` as
   `<name>-expected.png`, `-actual.png`, `-diff.png`.
3. Classify it — this is the only decision that matters:
   - **Intended change** (you edited the theme, a layout, or copy): accept it, see below.
   - **Regression**: fix the code. Do not update the baseline.
   - **Noise** (the same surface diffs on a re-run with no code change): the masking is wrong —
     find the volatile region and pin or mask it. Raising `maxDiffPixels` / `threshold` is how a
     visual suite becomes the thing everyone ignores; the env overrides
     (`VISUAL_MAX_DIFF_PIXELS=0`, `VISUAL_PIXEL_THRESHOLD=…`) exist to *measure* noise, not to hide
     it.
4. Confirm it is not flake before accepting anything: `npm run test:e2e:visual` twice in a row.
   A suite that passes once is not passing.

### Accepting a new baseline

```bash
cd frontend
npm run test:e2e:visual:update
npm run test:e2e:visual            # must now be green with no --update
git add e2e/visual-regression.spec.ts-snapshots
```

Commit the PNGs **in the same commit as the change that caused them**, and say in the message which
surfaces moved and why. A baseline update with no explanation is indistinguishable from a regression
someone rubber-stamped. Baselines are per-platform (`…-darwin.png`): regenerate on the same kind of
machine, and if a new OS/arch joins, add its baselines rather than loosening the tolerances.

## 8. Standing hazards the suites revealed (2026-08-04)

Ranked by what they'd cost if left alone.

### 8a. Tailwind utility classes are inert — colours repaired, layout utilities still dead

`tailwindcss@^4` is a devDependency and `src/index.css` starts with `@import "tailwindcss"`, but
Tailwind v4 needs **either** `@tailwindcss/vite` **or** `@tailwindcss/postcss` and **neither is
installed**. Verified against the shipped bundle: `.flex-col`, `.justify-between`, `.min-h-dvh`,
`.items-center` appear **zero** times in `dist/assets/*.css`.

Measured blast radius: **~1,452 utility occurrences across ~49 files, 77 distinct utilities**
(`flex` ×193, `text-center` ×76, `mb-4` ×66 …). The app's real styling is the hand-written CSS in
`index.css`, tuned to look right *without* them.

**"Just enable Tailwind" is the DANGEROUS option**, and this is measured, not theoretical: it was
tried on 2026-08-04 and reverted. Installing `@tailwindcss/vite` applied ~1,450 dormant declarations
at once and diffed **8 of 10 visual baselines**, including type sizes on nearly every screen. That is
a layout regression, not an improvement.

**Resolved instead (option C, 2026-08-04):** only the **colour** classes were revived, via 14
hand-written escaped rules at the end of `index.css`. Those **204 occurrences** across 15 classes
were the subset whose deadness was a genuine visual bug — every `text-[--text-tertiary]` (×115) and
`text-[--text-secondary]` (×51) painted full-strength body colour, so captions, hints and helper text
had **no hierarchy at all**. Reviving them changed **0.03% of pixels and zero layout**; 6 baselines
updated after review. Three of the classes turned out to reference variables that never existed
(`--accent-magenta`, `--panel-border`, `--warning`) — those call sites were **fixed**, not shimmed,
since shimming a typo just hides it.

The remaining ~1,450 layout/spacing utilities are still inert and still dead code, so **the rule for
new code is unchanged: do not add Tailwind utility classes.** Style with the hand-written CSS.

`src/__tests__/tailwindNotCompiled.test.ts` guards all of it (4 tests) and each assertion has been
mutation-tested to prove it actually fails:
- the plugin is still absent, and the dead-class count is not growing;
- every `[--var]` colour class used in `.tsx` has a matching shim rule;
- every shim rule's **body** resolves a **declared** variable (a shim named `--text-tertiary` whose
  body says `var(--text-tertiarry)` renders as the inherited colour while looking correct at the call
  site — this exact bug passed the first version of the test);
- no shim rule exists for a class nobody uses.

### 8b. `frontend/e2e/` is not typechecked — FIXED 2026-08-04

`tsconfig.app.json` was `include: ["src"]`, so none of the 30 files under `e2e/` was ever
type-checked, and a type error there was invisible to `npm run build`.

**Two separate problems, both now fixed.**

**(1) `npx tsc --noEmit` checks NOTHING in this repo.** `tsconfig.json` has `files: []` and only
project references, so a bare invocation has no inputs and exits 0 on any tree. Verified by dropping
`const x: number = "str"` into `src/` — `tsc --noEmit` reported nothing; `tsc -b` caught it. Any
"typecheck passes" claim from a bare `tsc` is worthless. **The gate is `tsc -b`**, which is what
`npm run build` runs.

**(2) Nothing covered `e2e/`.** Now there is a third project, `tsconfig.test.json`, covering `e2e/` +
`src/__tests__` + `*.test.ts(x)`, referenced from the solution file. `tsconfig.app.json` gained a
matching `exclude`, which is deliberate and load-bearing: test code needs Node types (`readFileSync`,
`Buffer`), and app code must NOT have them, or `process.env.FOO` in a component would typecheck and
then be `undefined` in the browser. Both directions are verified — an error injected into
`e2e/liveGameHarness.ts` now fails the build, and `process` in `src/config.ts` still fails to compile.

Turning it on found **7 real errors**, all fixed:
- `liveGameHarness.ts` branched on `options.reloadOnly`, a property its own options interface never
  declared. No caller ever passed it, so `page.reload()` was unreachable — dead code that could not
  run, and could not be seen. Branch removed.
- `bingo-authoring.spec.ts` ×4: bodies captured inside `page.route` handlers. `JSON.parse` returns
  `any`, which narrows the captured `let` to its *declared* (nullable) type, and at the assertion site
  TS still thinks it is `null`, so `body?.deck` resolves to `never`. Now read via a `capturedDeck()`
  helper that also turns "route never fired" into a clear message instead of a bare
  "cannot read properties of undefined".
- two unused bindings (`testInfo`, `liveApiHeaders`) — `noUnusedLocals` earning its keep immediately.

Guarded by `src/__tests__/typecheckCoverage.test.ts` (3 tests, each mutation-tested): every `.ts(x)`
file under `src/` and `e2e/` is claimed by some project; all three projects are referenced; and no
npm script runs a bare `tsc`/`tsc --noEmit`.

### 8b-2. Screenshot baselines that nothing ran — FIXED 2026-08-04

Found while verifying 8b. `scripts/visual-regression.sh` ran **only** `visual-regression.spec.ts`,
but two other specs also call `toHaveScreenshot`: `bingo-authoring` (2 baselines) and `drawing-game`
(2 baselines). Those 4 were never exercised by `npm run test:e2e:visual`, and **both specs were
failing on master** against baselines last refreshed 2026-05-31 — the Bingo one off by 62px of
height. Invisible for 2+ months, because the command people actually run genuinely passed.

Confirmed the failures pre-dated the Tailwind colour work by re-running with the old `index.css`:
still failing. Reviewed both renderings (correct), refreshed the baselines, and added the two specs
to a `VISUAL_SPECS` array in the runner — the visual suite is now **16 tests, not 10**.
`src/__tests__/visualSuiteCoverage.test.ts` fails if a screenshot-bearing spec is missing from that
array, or if a `-snapshots` directory exists for a spec the runner does not execute.

A baseline nobody runs is worse than no baseline: it reads as coverage and provides none.

### 8c. The shared dev SQLite file makes local suites interfere — FIXED 2026-08-04

`backend/data/revelry.db` was shared by pytest, the local e2e suite, and `make dev`, because `DB_DIR`
defaulted to `backend/data`. Two agents running suites concurrently produced *four* "insufficient
balance" failures that looked exactly like an economy bug and were pure cross-contamination, plus a
flake in `test_e2e.py::TestTokenEconomyE2E::test_history_scoped_to_wallet`, which asserts an
**absolute row count** and so breaks whenever anything else writes. Running the tests also mutated
the developer's own dev data.

Fixed with an autouse `isolate_test_database` fixture in `backend/tests/conftest.py`: every test gets
its own `tmp_path` SQLite file. Five files already did this by hand (`test_auth`, `test_admin`,
`test_money_rails`, `test_round1_fixes`, `test_wallet_identity`); **the other 76 did not**.

Two details are load-bearing:
- **Replace `db._local` wholesale** with a fresh `threading.local()`. Connections are cached
  thread-locally and `_get_conn()` reads `DB_PATH` only when it opens one, so patching the path alone
  leaves an already-open handle to the old file.
- **`db.init_db()` belongs in that fixture, not in `fund_test_wallet`.** `test_e2e.py` deliberately
  overrides `fund_test_wallet` with a no-op (it wants the real token functions), so schema creation
  living there never ran for that suite. This was invisible while the shared dev database was already
  initialised; the moment each test got an empty file, all 20 e2e tests failed with
  `no such table: wallets`.

Verified: 1399 pass, and `backend/data/revelry.db` is byte-identical (same md5) before and after a
full run. Cost is ~50s → ~60s.

### 8d. Legacy `test_e2e.py` stalls — historical investigation and October 10 fixture fix

Was: three consecutive runs gave 20 pass (10.9s) → 1 fail (29.4s) → 3 fail (57.4s), runtime roughly
doubling. 8c was one confirmed contributor; fixing it plus a missing `mafia_timer_task` cancellation
in `_teardown_rooms` (Room creates **three** cancellable tasks, the teardown cancelled two) took the
rate from **~1 in 6 to 1 in 25**, with runtime now pinned at 4.86–4.97s instead of doubling.

**August 4 conclusion: it was not fixed.** The observed residual at that time:
- always the same test, `TestExportImportE2E::test_generate_export_import_play`;
- always a 15s stall in `recv_until` waiting for `QUESTION` with **no messages at all** arriving;
- **0/10 failures when run in isolation** (and 0.05s there vs ~5s in-file);
- ordering is deterministic — `pytest-randomly` is not installed — so this is *time-dependent
  cross-test interference*, not an ordering dependency;
- not the game's own question timer: `create_room` passes `time_limit=30`, longer than the 15s
  receive timeout.

Because it cannot be reproduced on demand, the timeout message now dumps live thread names and room
codes, and states that the blocked `receive_json` thread survives and will race any later recv on the
same socket. The next occurrence is the evidence; don't discard it.

**First captured occurrence (2026-08-04, post-instrumentation):** at stall time the live threads
were `MainThread, Thread-141 (_receive), asyncio-portal-10ca8c7d0, asyncio-portal-10cb097f0,
asyncio_0, pytest_timeout` — **two anyio blocking-portal threads coexisting**, i.e. two TestClient
event loops alive at once, with the room (`DWRVL8`) still registered. Best current hypothesis: a
lingering portal from an earlier test's TestClient keeps a second loop alive and the WS delivery
lands on the wrong one. Also honestly noted: observed rate that day was ~3/12 (vs 1/25 measured
earlier) in runs that followed unrelated request-path changes (S2 middleware) — could be noise at
these sample sizes, could be timing perturbation; the failure signature was identical.

**Do not bisect this one run per step.** A ~4% failure rate means a single green run proves nothing —
that mistake has already produced a confidently wrong conclusion once here. Note also that 10
consecutive passes looked like a fix during this very session, and run 20 then failed; 25 runs was
what it took to see it.

#### October 10, 2026 — reproduced and isolated to simultaneous test portals

The unchanged serial `test_e2e.py -q -s` rerun, after other broad/browser processes finished,
failed `TestGameResetE2E` with 19 passes and the same 15-second `QUESTION after no messages`
stall. Its live thread dump showed two `asyncio-portal-*` threads. This disproves the earlier
claim that the remaining stall requires capture or a companion file; it preserves the August
measurements as dated evidence rather than replacing them.

The installed Starlette `TestClient._portal_factory` creates a new blocking portal for each
websocket unless the client is entered as a context manager. This suite had a module-level client
but never entered it. Organizer and player websocket sessions therefore ran on distinct event
loops while sharing one `Room`. `Room.broadcast` could send to a player's AnyIO memory stream
from the organizer's loop after the player was already waiting; that cross-loop queue wakeup can
stay asleep. Two concurrent portals need not be leftovers from earlier tests, so the earlier
portal-accumulation explanation is superseded for this local reproduction.

The test-only `shared_client_portal` autouse fixture now enters `with client` per test after state
isolation, giving HTTP and organizer/player/spectator sockets one loop and closing it before
teardown. A regression asserts all three sockets share that portal and receives `QUESTION` on
the player before the organizer. The receive timeout remains 15 seconds; diagnostic dumps and
timeout socket-close cleanup remain in place. No production WebSocket behavior changed.

Qualification: the first corrected run passed all 21 tests, followed by 25 independent serial
runs of 21 tests each. Three capture-on companion runs of `test_ws_flow.py test_e2e.py` each
passed 57 tests. No timeout/waiver was added. Original failed and subsequent passing diagnostic
logs were retained privately for this local review. This closes the demonstrated test-fixture
race locally; the next exact-source CI serial/socket run remains its required external evidence.

## 9. Release-candidate qualification and promotion evidence

The operational sequence and current gate decisions live in
[PROD-ROLLOUT-2026-10.md](PROD-ROLLOUT-2026-10.md). Deployed versions and dated results live in
[DEPLOY.md](DEPLOY.md). This section defines the repeatable qualification contract; a checked
runbook item must point to evidence rather than inherit a previous release's pass.

### Candidate identity and evidence

Each candidate must record its runtime commit, immutable Docker image ID (or registry digest),
OCI revision label, backend-served SPA bundle, separately built IONOS bundle/source/build settings,
database prefix and migration checksums, and effective configuration without secret values.
Record the Revelry consumer source/deployment identity as well: callbacks and workspace behavior
depend on both services. A source label alone does not prove the running container's identity.
Each test result must include UTC time, target, candidate identity, command or scenario, pass/fail/
skip counts, fixture IDs, cleanup outcome, and a durable report location or CI URL. Reports that
print the tester's local `repo commit` must not be treated as proof of the remote runtime commit.
Copy release evidence out of temporary directories before relying on it for later promotion.
Remove bearer tokens, signed launch URLs, credentials, and private gameplay payloads from shared
reports; retain access-controlled recovery material separately.

| Qualification | Required evidence | Promotion gate |
|---|---|---|
| Exact-source CI | All five jobs in `.github/workflows/ci.yml`: `backend-test`, `backend-postgres-parity`, `backend-supabase-rest`, `frontend-build`, `frontend-e2e` | Required jobs pass on the selected runtime source; real Postgres/PostgREST tests must execute rather than silently skip |
| Browser behavior | Catalog-driven all-games and podium continuation against the qualified gamma runtime; mobile/desktop checks for changed UI | Required; explicitly reasoned coverage exceptions remain visible |
| Persistence | Raw Postgres and actual `supabase_db`/PostgREST money, identity, atomic save, ownership, failure rollback and concurrency checks; prefix-specific live migration verification | Required; concurrency evidence follows the repeated CI race checks |
| Runtime and lifecycle | Gamma API regression, bounded load/reconnect for room/socket changes, intentional cancellation without receive-after-close errors, zero run-owned active rooms after cleanup | Required for affected runtime paths |
| Revelry integration | Actual consumer save/edit/start/re-entry, completion/results callback, authenticated hub return, fresh managed session, staging/cancellation/reconnect, advertised launchability and permission boundaries | Required; distinguish actual browser role coverage from minted launch tokens |
| Production configuration | Reviewed policy/flags, catalog enablement, auth audiences, origin/redirect/callback/media routing and both frontend surfaces | Required before swap; gamma values are not the production baseline |
| Visual snapshots | Reviewed diffs on a platform with committed baselines; changed surfaces checked on desktop/mobile | CI visual step is currently advisory (`continue-on-error`); green CI does not establish a strict visual pass |
| Coverage reports | Backend/frontend/Supabase coverage artifacts | Visibility only; no configured percentage floor currently gates CI |
| Real payment / camera / native | Separate evidence or explicitly scoped release decision as described below | Never inferred from invalid-input API probes or browser-only tests |

Do not add overlapping focused-test counts to broad-suite counts. A final runtime delta can use
previous broad gamma evidence only when its exact diff is reviewed, unaffected engines/frontend
are demonstrated unchanged, exact-source CI passes, and focused tests plus live probes cover the
changed behavior. Record both source revisions and the rationale. A narrow final probe must never
be described as a rerun of the entire live suite. New game behavior, persistence contracts, shared
room state or unexplained live failures require broader requalification.

### Revelry performance and data-integrity gate

Qualify the actual Revelry workspace endpoint and LocalPlay resolve independently with the same
authorized party and comparable content. Include a representative large prepared-content library
(at least the 86-item case observed in October 2026), initial synchronization, repeated unchanged
reads, and concurrent completion/edit activity. Record item count, response size, per-request
timings, consumer version, and the production client deadline obtained from that client's deployed
configuration. Every measured accepted request must complete within that deadline, and the
release decision must document the remaining timing margin. An unknown deadline leaves the gate
open. Preserve prepared IDs, party ownership, content-version mapping, and locked/used status;
repeated unchanged refreshes must not require a serial read/update for each prepared item.

The October consumer workspace measurement (16.22 seconds for 86 items versus 0.69 seconds for
LocalPlay resolve) is an unresolved release gate, not a LocalPlay qualification failure by itself.
The embedded gamma harness allows 30 seconds for that specific diagnostic workspace read; its
other Revelry requests remain bounded separately. That allowance does not establish compliance
with a production client deadline. Do not close this gate by deleting historical QA content,
reducing the production library limit, or increasing the diagnostic timeout. Re-run paired
integration/performance scenarios after the external consumer fix and record both deployed
service versions. Contract changes require affected LocalPlay requalification as well.

### Production smoke scope and fixture ownership

The default `scripts/regression.py --target prod` is read-mostly: it creates a fresh synthetic
wallet and, when enabled, a referral code. It rejects deliberately invalid payment inputs; it
does not create gameplay rooms without `--deep`. Its production web target still includes legacy
`/quiz/` paths, so separately check the current IONOS root, its actual entry bundle, legal pages,
and effective configuration. Classify legacy-path warnings using the current routing ledger;
do not equate that legacy host check with verification of the current root frontend.

Use a bounded, authorized QA smoke during promotion: one disposable standalone room and one
designated Revelry QA party, synthetic host/guests only, serial operation, explicit spark/room
budget, and cancellation verified in both services. Exercise reconnect, one start debit,
standalone replay charged only on the next successful start, completion mirrored into Revelry,
and fresh managed-session continuation with the old results unchanged. Check wrong-party/scope
rejection and absence of private answers, role secrets, or credentials in public callbacks/results.
`--deep` sweeps the catalog and also invokes generation unless `--skip-generate` is set;
`--games` scopes the sweep, and `--no-play` omits its deliberate start. Review those flags and
budget before selecting a targeted deep probe. Whole-catalog gamma/Playwright/Revelry matrices
and many-room load runs must not be repointed to production. Production load smoke requires
explicit authorization and a separately reviewed capacity budget.

Every stateful run needs a manifest of created device/wallet IDs, party/session/room IDs,
content IDs and upload paths, with creation time and run identifier. Teardown operates only on
objects positively identified as created by that run. Verify zero remaining run-owned active
sessions/rooms and report failed cleanup as a gate failure. Remove run-owned prepared content or
uploads only through supported authorized operations; otherwise record retained fixtures and
their owner instead of deleting historical data. Protect useful results evidence before cleanup.
The existing seeded gamma party contains retained historical fixtures, so prefixes such as
`Gamma E2E` or `Revelry Matrix` alone are insufficient proof of current-run ownership.

### Gaps, waivers, and rerun policy

- **Photo Clue:** its camera play-through waiver does not waive catalog, creation or launch checks.
  A release affecting camera behavior needs real-device evidence before approving that surface.
- **Payments:** gamma's expected missing-key Stripe rejection and production invalid-signature
  rejection establish guards only. They do not establish paid checkout, IAP fulfillment, refunds
  or retry behavior with real providers. Record separate controlled provider/test-environment
  evidence and a release-owner decision for affected money paths; ordinary production smoke
  never completes a purchase.
- **Native:** browser hub return does not prove installed iOS/Android app return navigation,
  signed handoffs, cached configuration, or a store binary update. Require simulator/device and
  signed-build evidence for native changes; record the deployed binary/version separately.
- **Advisory results and skips:** every exception has a reason, affected surface, accountable
  reviewer, revisit condition, and scope. An unresolved correctness, ownership, money or security
  failure is a no-go; it cannot be waived by relabeling it as flaky or advisory.

Documentation-only commits require diff/link/command validation and evidence consistency checks;
they do not invalidate an otherwise unchanged qualified runtime image. Test-only changes require
the affected harness/type checks and review of whether previous evidence still proves the intended
assertion. Runtime, dependency, image-build or frontend-bundle changes create a new candidate:
rerun exact-source CI, affected local/gamma layers and the shared all-games/continuation gates.
Migration/configuration changes require prefix/configuration verification and affected persistence,
auth, billing, routing and callback scenarios even if the image is unchanged. An external Revelry
deployment invalidates the paired integration/performance evidence until that service pair is
retested. Preserve failures and their cause analysis; rerun only after a fix or a documented
diagnostic reason, and do not accept an unexplained isolated pass as release qualification.
