# Handoff for the Revelry team

Please review the Revelry side of the LocalPlay integration, make any necessary
Revelry-side fixes on your branch, update the specs, and test on gamma only.
Leave production, shared infrastructure, credentials, SQL and LocalPlay deployments
unchanged. Check current release evidence and your repository's safety rules
before testing. Coordinate any new owned fixtures. Do not reuse previous claims
or replay callbacks.

LocalPlay gamma runs Docker config `9f786784a623` from `ed6ba1cb` with
the retained `index-DGy-BmTC.js` client. Revelry gamma was `ec6c0909`.
The stock two-player quiz passed reconnect, scores and all three callbacks.
A separate real lobby cancellation passed terminal reload and return.

Please address these items in order.

1. **Verify the atomic receiver and its production prerequisites.** The
   recorded production backend `e8b97eca` can claim an event before applying
   it. A simulated failed apply returned 500. The retry returned duplicate
   200 with the mirror still in the lobby. Verify the gamma atomic inbox and
   projection path, including its activation flags and RPCs. Inject a failed
   apply in disposable tests, retry the identical game and content events,
   and prove exactly one durable effect. Report a read-only assessment of
   historical discrepancies and a safe repair plan. Do not force replay.
2. **Explain the stale creation receipt on December 23.** For the reserved
   two-seat lobby cancellation around 07:22–07:23 UTC, both events were
   processed once. Creation was received first and processed first, but
   finished no earlier than the cancellation event time. The mirror already
   existed at creation processing. Creation was `ignored_stale`, cancellation
   was `applied`. Both systems ended cancelled and nonjoinable, with no podium
   and the correct final cancellation clock. Verify whether a refresh applied
   newer state before inbox processing. Add a deterministic regression for
   delayed creation racing cancellation. Prove that the newer state wins and
   the room never reopens. Ask for the private fixture reference if needed.
3. **Preserve explicit party scope and grouped library reads.** Confirm
   content GET/DELETE always carry the party, including recovery paths.
   Exercise prepare, version, delete, stale responses and cross-party denial.
   The gamma revision passed 166 offline callback and workspace checks. Its
   425-item mock used three reads for two changed rows. Measure actual hosted
   planner latency and request counts on representative libraries.
4. **Verify embedded clients.** Test authenticated planner launch, player
   reload, guest return after cancellation and supported cached/native builds.
   The old LocalPlay web client `index-DVC_Y4mt.js` loses its return button
   after a cancelled-game reload. The LocalPlay gamma client passed. Keep
   authorization, seat ownership and minimum-version policies intact.

Return exact source and revision identifiers, test results, residual risks,
rollback prerequisites and your recommended promotion order. No production
deployment, configuration changes or migrations are authorized.
