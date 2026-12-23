# December 2026 LocalPlay candidate evidence

> **Later December 23 update.** [Gamma release and hosted verification](GAMMA-RELEASE-2026-12-23.md)
> supersede the earlier SSH, Photo Clue and gamma qualification findings below.
> The earlier image is historical. Production remains **NO-GO**.

## December 23 source reconciliation and preparation

Production remains **NO-GO**; no hosted deployment, SQL application or Revelry
configuration change occurred. The exact identities, tests, migration files,
remaining gates and state-preserving recovery requirements are in
[the production preparation packet](PROD-PREPARATION-2026-12-23.md).

The owner supplied Revelry's December 22 switch/readiness records and the reclaim
and activity patches. The clean archived source is not current LocalPlay Git
history. Reconciliation preserved remote `7c083d12`, the unpublished `00170609`
work, the original dirty checkout and newer runtime behavior. It also ported the
archived retry and deleted-ownership foundation, with regression tests.

Frozen runtime source is `a7928b1a600234902622000238c026db043421c2`.
The local linux/amd64 qualification descriptor is
`sha256:2687e52cd03336ddf710ee579700c90a084e300760c4cdf91783c259e7f2a5a2`,
config `sha256:01e6ee43171139d64e22212996b056a37a36678569cecd7986b1682b4cbfbc34`.
The saved image label and config digest were verified. All packaged Python files
match the source and all 46 retained static files match the tested gamma base.
No source-built frontend or IONOS artifact was published.

Local results, with overlapping selections not additive:

- SQLite broad backend: **1,930 passed / 140 opt-in skips**; serial WebSocket
  E2E **21 passed**. Sanitized environment, disabled dotenv and disposable paths.
- Real disposable PostgREST/PostgreSQL broad target: **2,067 passed / 30 opt-in
  skips**, **85%** Supabase-layer coverage. Separate ownership-migration **16**
  and parity/safety/account **56** passes; both prefixes, old writes, ACLs,
  idempotent migration, transaction rollback and unrelated sentinel checks.
- Exact read-only network-none candidate image: **306 passed**, Python 3.14.8;
  source-host tests used Python 3.14.2. Existing warnings remained visible.
- Boundary/actual-source production-consumer pair: **49 passed**, provider-free
  synthetic storage/transport. The actual old callback code's failed-effect,
  then duplicate-acknowledgment limitation was reproduced, not repaired.
- Frontend source: **579 passed**, TypeScript/Vite build passed. Source browser
  all-games/podium: **78 passed / 1 existing camera waiver**. This does not bind
  the newly built frontend to the retained serving artifact. A second **78 pass /
  1 camera waiver** run exercised the exact retained gamma bundle against the
  candidate; all 46 asset hashes stayed identical and owned servers stopped.

The three named disposable database containers were removed after ID checks.
Four pre-existing local application containers remained running. No hosted DB,
shared login, migration ledger, provider or financial state was mutated by tests.
Local test configuration excluded hosted credentials.

Fresh provider checks bind the actual Revelry production digest to its recorded
`e8b97eca` source and confirm gamma `ec6c0909-open`. All 45 HTTP-safe gamma static
assets match the pinned 46-file image inventory; `.htaccess` is not fetched.
Both LocalPlay environments returned 200 for health/config/catalog (38 games).
Existing pinned SSH timed out; read-only VPC inspection found no applicable IAP
SSH allow rule. Full current VM image/source/static and production rollback
captures are therefore **not established**. The prepared bounded reader was
reviewed offline, not run. No access rule or infrastructure setting was changed.

The owner-private receipt/artifact directory is
`backupenv/quiz/production-preparation-20261223/` (ignored by Git). It retains
source/SQL/image manifests, test receipts/logs, read-only checks, exact optional
consumer fixture hashes and recovery results. Raw credentials, environment,
room snapshots and provider error bodies are excluded from this public ledger.

Cross-image recovery passed in three fresh read-only/network-none containers:
candidate → exact prior gamma artifact → candidate. Real snapshot save/load and
JOIN handling preserved score 97, answered state and capabilities; the prior
process accepted a new seat which the candidate then restored from the newest
state. Wrong proof and repeat-answer checks passed, exact snapshot hashes matched
both handoffs, and all owned containers were absent afterward. Receipt SHA-256
`b923032b3032b1636cf3f1cbbd10c03c819dc03d8b9af7e23f5e89eab94bb855`. This
seeded gamma artifact-pair proof does not qualify the unavailable actual prior
production image or replace fresh production database recovery proof.

A subsequent artifact review found a **Photo Clue compatibility blocker** in
both captured production and retained gamma JavaScript: the old clients ignore
the signed upload response's attachment proof and send only asset ID/image URL.
Candidate socket authorization rejects that frame and keeps the round waiting.
The new source frontend sends the proof, but it is not the preserved packaged
artifact. No upload was sent to a hosted service. Existing missing-proof socket
regressions establish the rejection; the camera waiver does not close this gate.
The proof requirement remains intact. A compatible supported-client/artifact
strategy must qualify before promotion; no feature flag was changed.

The captured current production web client was also served byte-identically from
12 critical resources against the candidate using strictly loopback-routed
HTTP/WebSocket destinations. Canonical result: **75 passed / 3 newer-UI assertions
failed / 1 camera waiver**. The older binary lacks the suggestion strip and the tested default WYR game
uses a picker-based Play Again flow; prepared-content replay is a different
branch. Separate issued-capability/earned-score active
and podium reload, and actual picker → different game → new-room/start checks
passed. Keep the original canonical failures; this is not a 78-pass result or a
hosted/native/cache-upgrade qualification. Final receipt SHA-256
`e997fe37e98de2dfe03a6e42ff657b3846c8b6a946015b5882acd219bf4d39ed`.
All 12 served resources stayed byte-identical; the owned server stopped.
