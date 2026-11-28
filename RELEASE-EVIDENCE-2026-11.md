# November 2026 LocalPlay credential recovery

Dated November 27, 2026 PST (November 28 UTC). **Key-only gamma and production
recovery completed; the broader credential incident remains open.** The current
environment ledger is [DEPLOY.md](DEPLOY.md).

## Cause and scope

Production quiz-generation failures around November 26, 22:33 PST exhausted
three Gemini HTTP 400 attempts per failed request. Later direct backend tests
reproduced the failure in both environments. An isolated gamma probe using
`gemini-3.5-flash-lite` returned the specific provider reason `API_KEY_INVALID`.
The running gamma and production containers used the same invalid credential.
The earlier October security containment had revoked their exposed shared key.

The owner supplied a replacement key. An isolated probe with that key and the
deployed gamma prompt/parser generated five valid questions using
`gemini-2.5-flash-lite`. The subsequent rollout replaced only `GEMINI_API_KEY`,
qualified the actual gamma HTTP endpoint, then repeated the change in production.
The key was also persisted in each server environment file for future recreation.
No model selection, application code, frontend publication or schema migration
was included. This documentation commit is not the deployed backend source.

## Serving identity and acceptance

| Environment | Current container ID | Preserved immutable image |
|---|---|---|
| Gamma | `605253bb555804e4424a5466ab86da5851dcc21bf7d6d1b19986ffdae5381b52` | `sha256:7d1f4302175f208862c828b1afff2ea17dd15bf13021fcbbc79098905c2a295e` |
| Production | `9f6ba405059e40aeabc47ad6a5579ccfd44099d3fb3df8ccda3e8dfdc317c4ff` | `sha256:7b328e823c246c5d75627d21c5e67cc2ea8536190f8d933f6c0ffa7960ac7e5e` |

| Check | Gamma | Production |
|---|---|---|
| Actual public `POST /quiz/generate` | HTTP 200, five valid questions, 4.265s | HTTP 200, five valid questions, 4.010s |
| Successful response UTC | November 28, 00:07:14.370694 | November 28, 00:12:15.540056 |
| `Origin: capacitor://localhost` | Allowed | Allowed |
| Top-level `/app/*.py` hash parity | 51 files | 98 files |
| Complete serving static-tree parity | 46 files | 63 files |
| Existing image, non-key environment, launch/resources and data-mount parity | Passed | Passed |
| Persisted host environment change | Gemini key only | Gemini key only |
| Intended restart policy restored | Passed | Passed |
| Replaced revoked-key container | Stopped; restart disabled | Stopped; restart disabled |

The final readback at November 28, 00:13 UTC found `/health`, `/config/public` and
`/catalog` returning 200 in both environments; both catalogs contained 38 games.
Free/paid model settings remained `gemini-2.5-flash-lite`. A bounded Cloud Logging
read from gamma activation through this check returned zero ERROR-level backend
entries. This short observation is not a long-term reliability measurement.

Native-origin HTTP/CORS acceptance is not a physical-iPhone UI, sign-in, purchase,
gameplay or store-binary qualification. The existing iOS/web clients did not need
a rebuild for this backend credential change.

## Preservation and recovery

The operator retained the existing images and actual serving static bytes,
including gamma's earlier frontend repair. Complete source/candidate static
manifests included file hashes, modes and ownership. Production's initial
preflight refused an inconsistent hidden-file inventory before creating a
replacement; the visible inventory filter was corrected, and the complete
63-file tree was verified before activation.

Replacements were prepared in CREATED state with restart disabled. They did not
start a second process against the live room-snapshot mount. Immediately before
each cutover, active rooms and connections were zero. Gamma had no cached quizzes;
production had three, whose loss during restart the owner accepted. The old
process stopped before its replacement started. Existing data volumes and
database state were retained; normal owned-fixture API checks did not authorize
schema changes, shared-project cleanup or historical database restoration.

Private VM recovery records retain the exact launch configuration and static
archive. Recovery uses the preserved application artifacts/current data with
AI disabled if clean-key activation fails. It never restarts the revoked-key
environment or rewinds the shared database. This recovery procedure was prepared,
**not live-rehearsed**. Detailed secret-free receipts and the operator are retained
privately outside tracked source; existing server credentials were not exported
to the local evidence bundle.

## Explicit exception and remaining boundaries

The owner first approved an SSH-only backup exception. Later, after being told
about zero active games, three production cached quizzes, and the outstanding
backup/credential/financial prerequisites, the owner explicitly approved the
key-only gamma-to-production repair and necessary restarts. No new database
backup or restore rehearsal was performed for this operation.

This was not general production-release authorization, a standing backup waiver,
completion of other credential rotations, financial-containment clearance, or
qualification of unrelated local changes/migrations. The main Revelry Cloud Run
services and IONOS files were outside the operation.

The separately approved persistent SSH `/32` rule is described in
[the firewall record](DEPLOY.md#gcp-firewall-https-and-ssh-are-separate). Existing
SSH sources were preserved, and verified-key/pinned-host login passed. Its private
source address and any secret value must remain outside tracked documentation.

## Model lifecycle

As checked November 27, 2026, Google lists `gemini-2.5-flash-lite` as available
through the API with **no announced shutdown date**. Access to 2.5 models is
limited to prior active users. Recheck the
[official deprecation notice](https://aistudio.google.com/docs/deprecations#gemini-2.5-flash-models)
before a later model decision; this is a dated observation, not a support promise.
