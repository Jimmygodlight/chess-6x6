# Rankshift backend and transport review

Scope covers the same-origin room API, D1 through in-memory SQLite, the private Blob adapter through a fake SDK and conditional store, server match adjudication, client polling, and browser seat persistence through simulated storage. All fixtures are synthetic. No HTTP calls to a live site, database or provider. No browser results are claimed in this table.

| Feature and operation | Expected behavior | Before | Fix and retest |
| --- | --- | --- | --- |
| Full invitation preview | Show a full room once, without ongoing background requests | 51 reads in 60 simulated seconds | Stop public polling once seats fill. 1 read after the fix, a 98% reduction in this fixture |
| Same-browser tabs | Recover when a second tab joins | Room stayed unseated, including during a delayed first read | Observe changes to this room’s storage key and re-read. Two regression cases passed |
| Service rate limit | Respect server Retry-After | A visibility event sent a third read ahead of a 15-second limit | Hold automatic reads through the supplied bounded delay. Passed with a fake clock |
| Unresponsive response stream | End the spinner and reconcile without resending a move | A response body ignoring fetch cancellation held the operation open | Independent 10-second deadline, then read only. Passed |
| Conflicting room data | Keep the last validated revision | A second valid replay could replace a board at the same revision | Validate revision, round, replay continuity, result and seat transitions. Passed |
| Repeated create | One pending invitation | A second client call cancelled and replaced the pending request | Reject duplicate pending creation before touching client state. Passed |
| Legacy room recovery | Preserve both seats, original rules and moves | Existing restore tests passed | New in-memory test verified read-only opening of a pre-setup D1 row and an old legal h1-g1 rook move, with both seats retained |
| Corrupt stored state | Preserve a damaged row and return a private service error | 200 returned with missing host credentials | Validate seat, board and clock metadata on load. Six corrupt fixtures returned 503 on read and join without overwriting data |
| Stalled request body | Never commit an incomplete request | Still pending at 5 seconds | Cancel the stream and return 408 at 5 seconds. Verified zero rows created |
| Slow storage service | Keep the request within the 10-second function lifetime | No shared deadline | 8-second shared SDK abort signal. Simulated timeout returned a sanitized 503 without resubmitting the write |
| Clock expiry versus a bare king | Draw if the player with time left has only a king | The flagging side always lost | A legal 40-ply fixture ended in a timeout draw. Client validation accepted the actual position and rejected an ordinary starting position with that result |
| API, match, quota, storage and client contracts | Reject unauthorized or malformed data and handle races | Baseline 50 tests passed. Six new transport cases and two new API cases failed before changes | 63 passed twice in separate Node invocations, including strict seat continuity, cancellation, concurrent joins and moves, timeout, rematch, expiry and throttling |

The targeted check used `node --test test/{api,online,blob-room,limits,match}.test.ts` in Bash and a separate strict no-emit TypeScript check of the associated modules. See the release report for the full suite. No schema migration or production access was needed.

The 60-second measurement is a deterministic fake-clock count with immediately resolved mock responses. It does not predict provider bills or real latency. An unacknowledged creation can leave an inaccessible invite until expiry, so no mutation is retried automatically. Per-client budgets are per process. Durable seat and creation quotas exclude unrelated reads. Stored metadata is checked without rebuilding an entire historical board on each server read. Browser validation replays moves when the hash changes. Recovery after clearing all browser storage is unsupported. Provider configuration, live throttling, backups and network timing were not tested here.

## Browser verification

The 14 steps in `tools/journey-online.mjs` include 71 named interaction paths. These include navigation and recovery paths, not 71 unique buttons. All steps passed in two clean Chromium runs on disposable loopback databases. One used 1,366-pixel desktop windows, the other a 1,280-pixel host with 390-pixel guest and visitor windows. This exercised real browser controls using Playwright mouse and keyboard automation. It is not a physical phone or touch-device test.

The runs exercised game settings, clipboard copying, invitation cancellation, a timed game, a two-ply premove sequence, history and seat restoration after reload, a third visitor, leaving for other modes, draw refusal and agreement, replay sharing, rematch, resignation, same-browser two-tab recovery, and expiry handling. One intentional 503 and two expiry responses per run were browser route fixtures. A missing invitation hit the real loopback endpoint. Native sharing was intercepted with a test stub. No message was sent to anyone. Only the browser clipboard was checked for equality. No URLs, credentials or private game data are included here.
