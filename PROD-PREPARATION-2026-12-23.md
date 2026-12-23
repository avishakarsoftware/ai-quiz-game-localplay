# LocalPlay production preparation — December 23, 2026

> **Later December 23 update.** [Gamma release and hosted verification](GAMMA-RELEASE-2026-12-23.md)
> supersede the earlier SSH, Photo Clue and gamma qualification findings below.
> The earlier image is historical. Production remains **NO-GO**.

**Status: production NO-GO. Source reconciled and a local qualification image is
frozen; this is a preparation/report packet, not cutover authority.** The owner
requested the exact candidate, tests and blockers before production changes.
No Revelry deployment/configuration, hosted SQL, provider configuration or
production runtime has been changed by this preparation.

## Exact candidate and provenance

| Artifact | Identity |
| --- | --- |
| Reconciled source | `a7928b1a600234902622000238c026db043421c2` |
| Preparation branch | `codex/localplay-production-prep-20261223` |
| Base | Remote `7c083d123fb3854146bae71687d07b944b9a1142`, plus the existing local `00170609` account-session work |
| Qualification image descriptor | `sha256:2687e52cd03336ddf710ee579700c90a084e300760c4cdf91783c259e7f2a5a2` |
| Qualification image config | `sha256:01e6ee43171139d64e22212996b056a37a36678569cecd7986b1682b4cbfbc34` |
| Saved image archive | 291,052,544 bytes; SHA-256 `5850cfb3358a825b4c20549768517538c424e58686ddf1ee18460f9e3ace326b` |
| Preserved static tree | 46 files; sorted compact JSON hash-map plus LF SHA-256 `f7ee2ce7442fafd21d4e277084e60a76d8564a7a2ce356261172ad97c3b06aa8` |
| Base gamma descriptor | `sha256:35601e821eceb39473c6ef6a4cd76a94d4ecf097abc1a9a987af07c80c3b59e0` |
| Base gamma config | `sha256:14eda50a585fa996379bb5af1c7a95c848cf10075c1e0bffd960f554a2e2557b` |

Descriptors, image configs, source commits and registry digests are distinct.
The qualification image is cached locally and archived privately; there is no
registry publication or permission to load/start it on the shared VM.
Its label binds the source commit above. Later preparation documentation commits
do not change these runtime bytes. The build helper is
[`scripts/build-preserved-static-candidate.py`](scripts/build-preserved-static-candidate.py).
It requires a clean source tree, an exact cached base, no build network, and
byte equality for every packaged Python module and retained static asset.

The archive `57f42e83531be697352c28864543d92b54dc6f85` is an independent clean
export of the older serving source, not a descendant of current LocalPlay Git
history. Its pinned source bundle SHA-256 is
`ed4f7445dec4512a1ca49bdfd42ca2e1e827f9dd6c36b75fdc161c18a48e06e6`.
Whole-file replacement or merging that private history would lose newer work.
Reconciliation used checked patches and comparison of the backported foundation:

- Existing-seat reclaim requires the matching, nonempty, ASCII retained
  capability in both connected and disconnected paths; fresh distinct guests
  still join normally. Real socket tests preserve score and answered state.
- A versioned Revelry session's activity timestamp comes from durable state,
  rather than substituting a heartbeat at an unchanged resource clock.
  Legacy/unversioned and standalone behavior remains covered. Live status and
  joinability are not thereby proven immutable at every concurrent poll.
- Both callback senders refresh timestamp/signature per retry while retaining
  event identity, payload, occurrence time and idempotency identity.
- Deleted metadata recovery requires durable owner and clock proof. It returns
  sparse service metadata, never deleted questions, prompts or actor data.
  Historical ownerless tombstones are not backfilled or adopted.
- The deployed older Revelry service's bearer-only content GET/DELETE is
  supported by an endpoint-specific fallback. Only independently authenticated
  service requests can derive party context from a unique stored
  `revelry:party:<opaque-id>` owner. Explicit-party and authoring-token guards
  remain authoritative; public wallets and ambiguous identifiers fail closed.

Newer account-session, Photo Clue, game privacy, account deletion, stats and
snapshot code remains present. The original checkout, dirty files and unpublished
history were preserved. The source also retains newer frontend account work, but
**that source-built frontend is not the preserved serving static artifact**.
No IONOS publication or installed-app replacement is included.

## Observed environments and compatibility

Fresh read-only provider checks at December 23, 05:41:56 UTC verified project
identity and unchanged service brackets:

| Peer | Observed serving identity |
| --- | --- |
| Revelry production | `revelry-api-prod-00131-pin`, 100% `prod-rc`, generation 132; digest `sha256:6e484197bae03744cf2eef1caf2743269631a0352d09a083234b79d9e73c9b49` |
| Recorded production source binding | Backend `e8b97eca`, frontend `3ba2c4fb`, per Revelry's immutable-image release records |
| Revelry gamma | `revelry-api-gamma-ec6c0909-open`, 100% `gamma-fence`, `gamma-rc` on the same revision; generation 377; digest `sha256:11f439ce013cdffe1202d5fbad917d5d6620892022406e7e1d4ff3ae984399e1` |
| LocalPlay gamma | December 22 operator report: singleton `games-backend-gamma-guard-14eda50a585f-22dec`; fresh public assets match the cached artifact, but fresh VM source/image attestation is blocked |

The cached gamma image independently matches the published main/socket hashes
and complete 46-file static inventory. All 45 HTTP-safe static paths match the
live gamma responses; `.htaccess` is intentionally excluded from HTTP checks.
Both LocalPlay environments returned 200 for health, config and their 38-game
catalogs. These HTTP results do not identify a running image or prove its loaded
source. The existing pinned SSH route timed out. A separate read-only VPC check
found no matching existing IAP SSH allow rule. No firewall, IAM, SSH metadata or
access configuration was changed. A bounded VM reader was prepared and reviewed
offline but not executed; old one-shot operator claims were not reused.

The exact `e8b97eca` content-client methods have been exercised through the
candidate with synthetic transport/storage. Its actual callback route also
exposed a remaining consumer limitation: after an effect failed with HTTP 500,
the recovered-storage retry returned `200 duplicate:true` because the event had
already been claimed, without repairing the mirror. LocalPlay's fresh retry
signature cannot fix that receiver transaction boundary. The December 22 gamma
quiz used a different consumer and does not certify this production behavior.
The old consumer's sequential large-library workspace path is also unchanged.

The current public LocalPlay client was captured as 12 critical index/JS/CSS/font/
manifest resources and served byte-identically against a disposable candidate
backend. Absolute API/WebSocket destinations were routed to owned loopback,
with external requests blocked; this is a request-shape simulation, not a hosted
or complete cache capture. The unchanged canonical suite reported 75 passes,
three newer-podium-UI assertion failures and the camera waiver. The old bundle
has no suggestion strip; the tested default WYR game opens a picker on Play
Again rather than following the new immediate-replay oracle. Prepared-content
replay may follow another branch; this does not generalize all games. Separate checks passed actual older WYR picker → Odd Question → new room/start and earned-score/issued-capability recovery
through active-question and podium reloads. The initial failures remain retained;
no application or asset bytes were modified to turn them into canonical passes.

Valid account and guest requests retain their protocol. Stale/deleted account
sessions receive 401 before wallet fallback or spending; sign-in remains usable.
Old source clients can recover through reload/sign-in but may show a generic
in-place error. Actual supported installed-build inventory, physical-device
recovery, native return and purchase checks remain separate acceptance gates.
**Concrete Photo Clue client/artifact blocker:** both the captured production
`index-DVC_Y4mt.js` and preserved gamma `index-DGy-BmTC.js` discard the signed
upload response's `attachment_token` and send `PHOTO_CLUE_UPLOAD_READY` with
`asset_id`/`image_url` only. The candidate requires that proof, rejects the frame
with `Photo upload attachment token is required`, and leaves the round waiting.
HTTP upload signing/finalization can succeed first. This is an identified wire
mismatch, not merely an untested camera. The newer source frontend sends the
proof but is not the packaged retained bundle. Camera-waived passes do not
qualify this pairing. Do not remove the authorization check, trust a socket's
claimed wallet/URL, silently disable production features or assume installed
clients upgraded. Resolve a verifiably authorized compatibility path or obtain
a separately reviewed supported-client/artifact rollout decision, retaining the
existing managed-recovery fixes and all older referenced assets.
The public catalog labels Photo Clue `gamma` in both environments; public
config does not establish its effective per-client enablement. This preparation
makes no claim of a current production outage or a disabled-path exemption.
Confirm the supported release profile and existing clients without changing
policy simply to make qualification pass.

## Local qualification

See [the evidence ledger](RELEASE-EVIDENCE-2026-12.md). Counts overlap:

| Selection | Result |
| --- | --- |
| Broad backend, temporary SQLite | 1,930 passed; 140 opt-in skips |
| Serial WebSocket E2E | 21 passed |
| Broad backend with real disposable PostgREST/PostgreSQL and owner fixture enabled | 2,067 passed; 30 opt-in skips; Supabase layer 85% |
| Ownership migration, isolated network-none PostgreSQL | 16 passed; both prefixes, old writers, rollback, restricted ACLs and unrelated sentinel preserved |
| PostgreSQL parity/safety/account migration | 56 passed |
| Exact candidate image, read-only and network-none | 306 affected regressions passed on Python 3.14.8 |
| Deployed-consumer boundary and selected actual-source pair | 49 passed, including the characterized callback failure limitation |
| Frontend source unit/build | 579 passed; TypeScript/Vite build passed |
| Source standalone all-games and podium | 78 passed; one existing real-camera waiver |
| Exact retained gamma static against candidate | 78 passed; same camera waiver; all 46 hashes unchanged |
| Cross-image retained-state recovery | Candidate → prior gamma `14eda50a` → candidate passed in three fresh processes; actual production-prior artifact remains unverified |
| Captured current public production client | 75 canonical checks passed; 3 newer-UI assertions failed; 1 camera waiver. Separate issued-capability/earned-score reload and actual older picker→new-game flows passed |

Sandbox listener denials are retained separately from product assertions.
No assertions/timeouts or protocol guards were weakened to obtain passes.
The three owned database containers were removed after exact-ID checks; the four
pre-existing local application containers remained running.

## Schema prerequisite and shared-data boundary

The candidate includes two prepared migrations, **not remote applications**:

| Exact file | SHA-256 |
| --- | --- |
| `sql/migrations/20261013T010000_integration_deleted_content_ownership.sql` | `81145d37e149b9bc5d37f3cd7a83526e96d5b0bf164035f4eeca280e8e062eb6` |
| `sql/migrations/20261013T010000_integration_deleted_content_ownership_gamma.sql` | `9e5114f58dad055a8b07f4fd87decb40cbf336e39496c4fd41357b2c898f65a1` |

Each adds one nullable `external_owner_scope TEXT` column and replaces the
matching deletion-clock trigger function. Only opaque Revelry party scope is
retained; personal wallet owners stay NULL. No backfill, payload retention,
existing ledger edits, broad grants or cross-app cleanup is included.
The helper remains non-callable by runtime roles and tombstone privileges remain
restricted. Old writers supplying original columns passed isolated tests.

The actual production migration/function frontier is unknown in this preparation.
Do not assume these are the only outstanding prerequisites: current source also
requires the existing clock, atomic mutation, ownership and RPC foundations.
A missing ownership column currently raises a database error; historical NULL
owner does not authorize a deleted-content read. The gamma frontier also needs
verification: a successful stock quiz does not exercise every ownership path.
If LocalPlay DDL is missing, it is not the separately approved Revelry B1
callback replacement and needs its own impact/admission decision. No fake success is permitted.
Before any apply, verify exact column type/nullability/default, table/function
ownership, trigger bindings, RPC behavior, ACLs, dependencies, shared event hooks,
migration frontier and unrelated-app baseline. `IF NOT EXISTS` is not a catalog
proof. The migration's lock timeout is two seconds and statement timeout thirty
seconds; the operator must also enforce a cumulative transaction/window bound.

Never run `supabase db push/reset/execute`, replay pending history, restore a
shared project, modify shared Auth/settings or change another app's objects.
Any necessary production DDL needs its own exact reviewed apply and recovery
decision. Reuse already installed gamma foundations; the owner prohibited new
gamma database backups/restores for routine compatible code work.

## Required next sequence

1. **Resolve client/artifact compatibility first.** The currently packaged
   preserved bundle and captured production client do not send Photo Clue's
   required attachment proof. The source frontend does, but a source rebuild
   alone does not prove the retained managed-recovery fixes or installed/cached
   client overlap. Preserve authorization and retained assets; qualify the final
   compatible client/backend pair before a candidate promotion.
2. **Resolve the serving/production-compatibility blockers.** Obtain a
   fresh approved VM read route and independently bracket current gamma and
   production identities, Python/static trees, process/namespace, mounts, ports,
   restart policies and singleton ownership. Capture production's complete
   current static tree and stable entry/config bytes privately. Preserve all
   referenced older assets. The 46-file gamma tree does not certify preservation
   of production's previously reported 63-file tree.
3. **Finish the production consumer decision.** Keep Revelry unchanged under
   this request. Its callback preclaim/apply gap and workspace scaling gate
   remain open. Do not label the production pair fully qualified, weaken
   authorization or manually replay events to hide the failure. A separately
   scoped owner decision is required to resolve that consumer limitation.
4. **Finish schema and recovery admission.** Establish the actual production
   frontier and exact prerequisite changes. Before any production code, config
   or SQL mutation, capture exact prior artifacts/config/traffic, full database
   backup plus isolated restore verification, same-snapshot focused proof and
   compatible prior-code/retained-state recovery required by the production
   runbook. Historical December 21 evidence is not a fresh production seal.
   Do not renew a login or take a gamma database backup as a substitute.
5. **Requalify this different candidate on gamma.** The source differs from
   `14eda50a`; its historical quiz cannot be transferred. Require a fresh,
   reviewed LocalPlay-only code window, current quiet-work/ownership guards,
   exact image and preserved 46-file assets, compatible prior-code fallback,
   current data mounts and independently verifiable CLOSED/open handoff.
   Keep the current worker serving until preflight passes; never start a
   competing writer. Do not reuse spent switch, SQL, SSH or test claims.
6. **Use one new owned provider-free gamma quiz.** Two players, lobby/question/
   answered/podium reloads, retained capability and score, duplicate-answer
   denial, correct party/session binding, all three natural callback outcomes,
   matching ordered mirror results, exact archive and side-effect checks.
   Never count browser success alone as callback acceptance. Natural terminal
   closure, cached/installed-client and physical-device results remain explicit.
7. **Present the final production packet before cutover.** Bind source/image,
   dependency inventory, production static artifact, configuration equality,
   actual consumer, schema frontier, tests, rollback/containment, owner decision,
   quiet window and observation budgets. Do not use the broad deployment helper:
   it rebuilds assets and upserts OAuth configuration. No IONOS, Revelry, model,
   credential, financial-policy or native-store change is implicit.

## State-preserving rollback contract

The local qualification image and archive are retained, not promoted. A local
candidate→prior-gamma→candidate snapshot rehearsal is a gamma artifact-pair proof
only; it cannot stand in for the actual production artifact and accepted data.
The rehearsal used real snapshot save/load and JOIN handling, rejected wrong
proofs and duplicate answers, preserved score 97 and an additional seat accepted
by the prior gamma process, and compared exact snapshot bytes at both handoffs.
No database was opened. Private receipt SHA-256
`b923032b3032b1636cf3f1cbbd10c03c819dc03d8b9af7e23f5e89eab94bb855`.
Production's current prior image/config/static capture and rollback rehearsal
remain blockers while VM access is unavailable.

Before a production window, privately retain exact clean credential bindings,
container/process settings, immutable prior image, full static generations,
latest room/snapshot mounts and schema/RPC evidence. Keep one writer. On a
rejected handoff or unknown result, reconcile current identity and effect state
before another action; do not repeat stop/create/start after a timeout.
Recover with compatible code against the newest accepted data and current clean
keys. Do not rewind the database, erase callbacks/results, restore older
snapshots over newer ones or restart a retained revoked-key container. Keep
additive compatible schema when reverting code; incompatible retained state
requires containment and a newly reviewed fix-forward decision. In particular,
do not automatically reopen the known-defective `687c78` worker.

The production runbook's full/focused recovery proof and explicit reviewed
cutover decision remain required. There is no new backup exception in this
packet. Shared infrastructure and databases remain protected.
