# LocalPlay gamma release, December 23, 2026

LocalPlay gamma opened at 06:42:39 UTC. Production remains **NO-GO**.
This replaces the gamma status in the [earlier preparation packet](PROD-PREPARATION-2026-12-23.md).
Revelry gamma continued serving `revelry-api-gamma-ec6c0909-open`.
No Revelry deployment, configuration change, migration, production rollout,
provider change, IONOS publication or native release occurred.

## Serving artifact

| Item | Verified identity |
| --- | --- |
| Source | `ed6ba1cbea87ea899634376163ef3740199798aa` |
| Local image descriptor | `sha256:a20ad46098204c54c722262d8aad7788192d5237d748b572427d93ab5b7421a5` |
| Running Docker config | `sha256:9f786784a623e5b4c3a9e9dc7f67c6208d78aab30bdb95cb9927b1ae5472dccb` |
| Container | `games-backend-gamma-guard-9f786784a623-23dec` (`b2c0a57fc147`) |
| Private image archive SHA-256 | `fef21b9d416804a7e5b8c896d4ca73e602e3498bdf9891b2ab888e8c71840936` |
| Prior config retained, clean exit | `sha256:14eda50a585fa996379bb5af1c7a95c848cf10075c1e0bffd960f554a2e2557b` |
| Static inventory, sorted compact JSON with LF | `f7ee2ce7442fafd21d4e277084e60a76d8564a7a2ce356261172ad97c3b06aa8` |

The candidate includes the reconciled reclaim, clock, callback and deleted-owner
fixes, the newer account work and the [Photo Clue compatibility exchange](SPEC-GAME-PHOTO-CLUE.md#compatibility-with-cached-clients-december-23).
The build helper's `--gamma` mode labels a local gamma artifact. It has no
publish or cutover command. No automatic production promotion is allowed.

## Handoff and recovery

The permanent SSH allowlist excluded the operator's egress. Each temporary
TCP/22 rule used one independently verified IPv4 /32 and the existing unique
VM tag. The operator verified pinned login, removed each owned rule and
compared the firewall baseline. Future sessions need their own access check.
Do not rotate keys or broaden shared ingress for an address mismatch.

The running prior worker matched all 51 packaged Python modules and all 46
static files. Gamma returned the expected clock and ownership columns. The
paired read-only samples checked schema, historical flags and pending work,
including the three previous completed hosted quiz sessions. The old joinable
flags remained in place. The final isolated stats check found zero rooms,
connections and cached content. Snapshot storage was empty. Two staging
preflights stopped before load on an older retired container's policy and
a slow Docker inventory. The successor verified the exact historical
container and clean exit, and allowed a bounded longer inventory read.

The operator staged one untagged image without starting a second writer.
Admission closed around 06:40:42. After drain and matching readbacks, the
prior worker exited cleanly at 06:42:21. Docker started the replacement at
06:42:27. Direct and public closed checks returned 503 before activation.
Both returned 200 after activation. The admission interval was about 117 s.
Independent SSH readback verified all 52 runtime and 46 static hashes, zero
restarts, identical gamma environment, port, resource settings and data mount,
no competing running Docker owner, and unchanged production container identity.
All 45 HTTP-safe static paths matched after opening. The catalog had 38 games.

The offline candidate → prior gamma → candidate rehearsal preserved actual
snapshot bytes, a scored answer, seat capabilities and a new seat accepted by
the prior worker. The initial harness lacked its empty bind directory and
stopped before starting a worker. The corrected three-process run passed.
The local handoff fixtures covered delayed and lost acknowledgments, drift,
failed public closed checks, closed-worker recovery and refusal on saved,
ambiguous or already-open state.

**Recovery after opening requires a fresh state check.** Both guarded workers
start closed and refuse saved snapshots before application import. Do not
blindly restart either worker. Stop admission and reconcile current ownership,
in-flight work, durable state and snapshot compatibility. A nonempty snapshot
directory requires protected recovery with compatible startup code and the
newest accepted data. Do not clear snapshots, rewind the database or replay
callbacks. The prior worker lacks the new attachment guard. Reassess media
exposure before using it. No approval or operator window transfers to production.

## Verification

Selections overlap. The broad isolated SQLite run passed 1,918 tests with
144 skips. The serial WebSocket, callback recovery and production compatibility
selection passed 94, including the pinned older consumer failure scenario.
A separate network-isolated run of the exact image passed 94 socket, media
and reclaim tests. Both unchanged older browser bundles passed the two-player
Photo Clue file, guess and reveal test against the repaired local backend with
a simulated uploader. No physical camera, live media upload or provider-paid
generation was exercised.

[CI on the serving source](https://github.com/avishakarsoftware/ai-quiz-game-localplay/actions/runs/51267969733)
passed. The private receipt for the three-process rollback rehearsal has
SHA-256 `6fdc3c651a7972087bc588ef1c5f707c1b0abd6783d91c2396577faca5dbb377`.
All six temporary SSH windows have closure receipts.

## Hosted Revelry gamma acceptance

One reserved, two-seat, three-question stock quiz ran against the unchanged
gamma consumer. Browser checks covered lobby refresh, unanswered question,
answered reload with no second answer, both podium reloads, and rejection of
a saved credential for the wrong party/session followed by correct recovery.
The ordered scores were **3,409 and 0** on both sides. Each natural callback
(`game.session_created`, `game.started`, `game.completed`) had one attempt,
a processed receipt and an applied effect. Both sides showed a completed,
nonjoinable game. This completion did not emit a natural `ROOM_CLOSED`.

Only the owned party was archived. Its game, version, results and receipt
history remain. There was no residual presence, queued email, pack, generated
content, tombstone or unexpected party-scoped data. Reserved accounts, wallet,
transactions and ledgers matched baseline. Temporary login state was removed.
A local evidence reader initially rejected an access-time change after archive.
The corrected reader checked identity, size, modification and change times and
repeated only the bounded read-only postflight. No second game ran.

## Client source and supported versions

Follow-up `ea109fa714ec684db474d361a1dabc7a4a45af5a` restores the managed
player recovery behavior from verified bundle commit `1a433d74` on `dfcb266e`
while keeping the newer explicit Photo Clue proof and binding regressions.
The recovery archive SHA-256 is
`04dc3516d76021dd0b12e65475222f7a687e3d75732bfd5b8ae85e9d3dc67cee`.
The fresh frontend build, 715 unit tests, 11 service-worker checks, 16 recovery
and 10 persistence browser cases passed locally. The fresh build was **not
published**. Gamma retains its 46 original static files.

A separate loopback test cancelled a real lobby. The retained gamma bundle
(`index-DGy-BmTC.js`) and reconciled build cleared the credential and kept the
return action after reload without a new resolve or socket. The captured older
production bundle (`index-DVC_Y4mt.js`) initially handled `ROOM_CLOSED`, then
retried launch resolution on reload, received HTTP 409 and lost the return
button. It did not get another seat or socket. This was a local reproduction,
not a live production test. Keep the rejection. Plan an asset/cache and native
upgrade for supported clients and qualify the exact production delivery tree.

## Production remains blocked

* **Revelry** should carry the atomic callback receipt and effect path to the
  production consumer and prove failure/retry for game and content events.
  A pinned `e8b97eca` test with a failed apply produced HTTP 500 followed by a
  duplicate HTTP 200 while the mirror stayed in the lobby. Review historical
  inconsistencies with the owner before any repair. Do not replay blindly.
* **Revelry** should retain gamma's explicit party on content GET/DELETE,
  verify prepare/delete/version behavior and benchmark grouped reads on large
  libraries. LocalPlay supports the older bearer-only caller only when durable,
  unique stored ownership proves the party. Check authenticated planner,
  terminal return and installed clients together.
* **LocalPlay** still needs the exact production image, settings, static and
  schema/RPC inventory, current protected recovery and restore evidence, and
  a rollback rehearsal against that artifact pair before a production decision.
  See the later hosted cancellation and media results below. Verify the
  exact cached and installed production builds and physical iOS separately. A changed serving artifact needs new gamma checks.
  Keep the production safeguards in the [preparation packet](PROD-PREPARATION-2026-12-23.md).

## Subsequent offline checks

The pinned Revelry gamma revision `ec6c0909` passed 166 offline tests in
`test_games_atomic_callback_unit.py` and `test_games_workspace_reconciliation_unit.py`.
The 425-item fixture needed three reads and staged just the two changed rows.
These checks used fake storage with network connections disabled. Hosted
performance and real production SQL recovery still require separate evidence.

[Follow-up branch CI](https://github.com/avishakarsoftware/ai-quiz-game-localplay/actions/runs/51270296514)
exposed a test ordering race in Odd Question. The organizer could reveal before
the server had counted votes from separate player sockets. The test now waits
for the organizer's three-answer and two-vote syncs before advancing. All
original secrecy and scoring assertions remain. Under coverage, 100 full
rounds and the minimum-player rejection passed locally. This test-only fix
does not change the deployed worker or its assets.

The next [CI run](https://github.com/avishakarsoftware/ai-quiz-game-localplay/actions/runs/51271572078)
passed Odd Question but timed out waiting for a QUESTION in the podium-reset
scenario on its disposable PostgREST job. The same timeout reproduced locally
on attempt 34 with three independent TestClient portals and SQLite. Both
socket modules now use a single TestClient context per test, as the serial
end-to-end suite does. The reset test asserts that the organizer and both
players share the same portal. Stress under coverage passed 100 reset flows,
100 Odd Question rounds and 14 other cases without changing timeouts.

## Further gamma acceptance and client staging

This work keeps the live worker, all 46 deployed static files and Revelry
configuration unchanged. No production calls, direct SQL writes, account seeding,
backups or migrations were part of these additional checks. Gamma test actions
used the applications' normal APIs, WebSockets and media storage.

### Cancellation and return

A new two-seat stock lobby used an existing reserved host and wallet. An
authenticated host cancelled just that session after a guest reconnected.
Both guests received `ROOM_CLOSED`. One guest reloaded and used **Back to
Revelry Games** to reach the exact Revelry guest page. Both credential stores
were clear. No extra socket, resolve or answer occurred on terminal reload.
The hosted flow made 35 API requests. The owned undated fixture was archived.
Both records were cancelled and nonjoinable, without a podium. No queued
email, presence, unintended party records or reserved wallet/ledger drift
was found. The login file was removed.

The browser passed. The original audit expected two applied callbacks and
**did not pass that assertion**. Each receipt was processed once without an
error. Creation was `ignored_stale`, cancellation was `applied`. A separate
read-only comparison found that creation was received first and processed
first, but its processing finished no earlier than the cancellation event
time. The mirror existed before creation processing. Its final clock equals
the cancellation clock. This is consistent with stale protection, though the
earlier projection history needs confirmation by Revelry. No callback replay
or extra test game was used. See [the handoff](REVELRY-HANDOFF-2026-12-23.md).

### Standalone Photo Clue

One gamma room completed three rounds with three players, an organizer and
a spectator. Two players, the organizer and spectator used the retained web
client. The remaining player used the candidate entry and chunks via a
browser-only override on the deployed origin. All game traffic and storage
were live. Three synthetic images went through real signing, gamma-prefix
IONOS upload, finalize and CDN display. One source PNG exceeded 2 MiB and
the preview client converted it before signing. The spectator saw no early
answer or private prompt. Guess recovery after reload, all three reveals
and all five podiums passed. Each player earned 150 points. Normal gamma
test history and the three synthetic media objects remain. No personal
photos or paid generation were used.

### Local candidate and recovery

The current staged web tree has 54 files, inventory SHA-256
`1111786098fced44872c4c1baeefaa4cd4cfda9b02c1e8ce08e1a673c1680904`.
Only the staged index changed, adding eight versioned assets alongside all
older chunks. The original index is retained privately outside the serving
directory. The preview entry `index-B9HgbgNb.js` has SHA-256
`d60d31c17026ceba74d862e94daa415aa9614b8403349560b846e7ddf874ce97`.
The repeat web build matched. Qualification passed 719 frontend unit tests,
60 focused backend and staging checks, 11 service-worker cases 16 managed
recovery cases and 10 persistence cases. The [upgrade instructions](SPEC-TESTING.md#december-23-mixed-client-media-and-upgrade-checks)
require the actual prior inventory for each environment.

No staged tree or native package was published. A currently running old
program cannot gain the return fix until it loads updated code. Preserve
old assets and qualify the production generations separately. Production
image/schema inventory, protected restore and rollback against that actual
pair remain deferred under the no-production instruction.


### Simulator

The normal gamma Capacitor copy and unsigned iOS simulator build succeeded.
A separate iPhone 16 simulator on iOS 26.5 launched a gamma-only build with
purchases and analytics disabled. The catalog and test balance rendered.
The disposable simulator was removed. Physical camera, actual HEIC selection
and installed store binaries remain unverified. No dedicated phone was
available. No existing device or production installation was modified.
