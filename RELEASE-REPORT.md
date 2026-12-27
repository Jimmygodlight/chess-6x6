# Rankshift Chess 0.3.1 release report

> Historical report. After this audit, the owner chose to make the source public at [Jimmygodlight/chess-6x6](https://github.com/Jimmygodlight/chess-6x6). See [the current release guide](RELEASE.md) for deployment instructions.

[Play Rankshift Chess](https://one-knight-only-play.elated-basil-3696.chatgpt.site/) · [Feature map](audit/SCOPE.md) · [Control register](audit/CONTROLS.md) · [Native checklist](audit/IOS.md) · [Changelog](CHANGELOG.md)

## 1. Executive summary

**The public web game is ready for a limited launch.** Version 7 is live on the existing Cloudflare-backed Sites address. All 19 anonymous public GETs matched the tested build, including the HTML alias, script, stylesheet, icons, audio, manifest and offline worker. The deployment kept the database binding and made no schema changes. Private source remains in the owner's workspace. Independent hosting ownership and native iOS readiness remain open.

The team addressed failures that could lose a local save, strand a player, produce an incorrect result or leave stale game data visible. Existing local play, single-jump powers, old replays, puzzles, online invitations and three board sizes remain available. The clean checkout reproduced the same UI records, accessibility results and compiled Worker digest. A phone interaction sample missed the target. There is no field telemetry with which to assess actual player latency.

## 2. Pages and features reviewed

One web page has four modes, with the root and `/index.html` serving the same document. Play includes the computer and local two-player games. Puzzles rotate daily in UTC. Replay accepts four code generations. Online supports unlisted rooms. Setup, help, settings, import, install, promotion, confirmations, results, draw, invite and error screens are dialogs or conditional states. The native wrapper adds a replay library, file and share flows.

The primary suite covered **35 scenario areas**. Installation and native handoff were tested separately. The [discovery map](audit/SCOPE.md) records routes, entry and exit paths, background activity, the room API, storage, integration boundaries and absent features. Account login, payments, analytics, email, charts, search, server uploads and a separate light theme are not features of this game. There is no remote AI service. Computer play uses local chess search and has no claimed player rating.

## 3. Distinct controls

The [control register](audit/CONTROLS.md) lists 85 observed button, switch, option, square and history identifiers, six further web controls, and an extra iOS-only web control. The [iOS register](audit/IOS.md) covers 22 native actions. The total is **114**. Repeated placements of one command, dynamically generated board squares, shortcuts and alternate error paths are grouped. Distinct values in choice groups and promotion choices are counted separately.

## 4. Results by control

| Surface | Identified | Exercised | Passed at stated boundary | Failed on final run | Blocked |
|---|---:|---:|---:|---:|---:|
| Web | 91 | 91 | 91 | 0 | 0 |
| iOS-only web library entry | 1 | 1 | 1 | 0 | 0 |
| Native iOS UI and system actions | 22 | 0 | 0 | 0 | 22 |
| Total | **114** | **92** | **92** | **0** | **22** |

The 197 main journey records include different input methods, recovery cases and repeated commands. Install/help and the additional library button supply three more rows. Each record includes expected and observed outcomes, method, fix or retained behavior and rerun. The share, install and iOS message handlers passed at the browser boundary with controlled substitutes. Actual OS prompts, sheet completion and third-party delivery remain unverified. Reload, repeated actions, keyboard and touch were exercised where meaningful. The result does not cover every ordering of inputs, every square in every position or a rapid double-tap on each individual button.

## 5. Bugs found and fixed

Severity reflects likely player impact. No critical or high-severity security compromise was confirmed within this review. High-impact reliability issues were addressed first.

| Priority | Problem | Change and regression evidence |
|---|---|---|
| High · data loss | Denied or full storage silently discarded progress. A stale tab could replace newer local play. An in-memory seat appeared recoverable after refresh. | Check writes, surface a persistent warning and compare saved state before writing. Browser fixtures verified quota denial, recovery, two-tab isolation and temporary-seat cancellation. Over-limit local games preserve the earlier save. |
| High · integrity | Inconsistent stored metadata could be served. Same-revision room changes could replace a valid game. | Check seats, board dimensions, clock, round, revision and continuity. Six corrupt-state fixtures were refused without writes. Conflicting replies preserve the last accepted position. |
| High · availability | A hung bot, partial body, stalled service, offline readiness check or installer prompt could leave the player waiting. | Added deadlines, cancelled stale work and validated bot replies. Failure tests covered silent and malformed workers, incomplete requests, SDK failure, offline repair and double prompts. |
| Medium · rules | En passant paths could be absent from premoves. Some impossible castling and legacy jumps were offered. A stale resignation could override a finished game. A bare king won on time. | Corrected legality, replay and result handling. Verified promotion, en passant, mate, recapture, castling, all 960 layouts and a legal 40-ply timeout-draw fixture. |
| Medium · online recovery | Expired links repeatedly offered retry. A pending invitation could remain visible. A second tab missed seat acquisition. | Terminal screens now return to play. Reopen a seat on a matching storage change, validate the current revision and retry reads with backoff. Two-tab and outage tests passed. |
| Medium · user experience | Replay import ignored navigation history. Delayed clipboard results could affect a later dialog. Missing audio could delay usable feedback. | Validate and bound input, support Enter, Back and Forward, scope copy completion and load individual sound cues. Verified successful copy, denied clipboard fallback and decoded Web Audio playback. |
| Medium · offline and iOS | Cache status could be stale. Native reads, startup and library changes lacked recovery safeguards. | Scope caches to installation, check completeness, repair missing files and surface updates. Added iOS deadlines, file validation, duplicate and capacity checks and explicit removal confirmation. Only browser portions were executed. |
| Medium · accessibility | Labels, touch targets and the narrow invite dialog failed initial checks. | Corrected name and role semantics, focus, contrast, target height and wrapping. A 27 px modal overflow disappeared. All 54 final layout states passed the recorded checks. |
| Low · efficiency | Full-room previews kept polling, clocks updated outside live timed play and repeated board renders recreated many elements. | Stop polling full previews, schedule active visible clocks only, reuse buttons, move history and immutable-position results. Measured tradeoffs follow. |

[Detailed rules review](audit/RULES.md) · [Backend and transport checks](audit/MULTIPLAYER.md)

## 6. Defensive security and privacy

Used OWASP ASVS and the OWASP Top 10 as review guides for access control, sessions, data protection, injection, configuration, integrity, dependencies, logging and failure handling. This was a defensive review, without a certification or an intrusive production test.

| Boundary | Evidence and safeguards |
|---|---|
| Access and sessions | There is no login cookie. Random room credentials are held in the browser and checked via room-bound digests. The first joiner claims the other seat. Unseated visitors receive no game history. Origin, Fetch Metadata, content type and server-side seat, turn, legal move and revision checks apply. Reads do not renew seven-day inactivity expiry. |
| API and records | The sole POST endpoint limits input to 4,096 bytes. Browser responses are bounded at 8,192 bytes. Five-second request body, eight-second Vercel SDK and ten-second client deadlines apply at separate boundaries. Mutations are never automatically replayed. D1 uses bound SQL and conditional revisions. Storage capacity is 2,048 rooms. Per-client, global-creation and per-seat limits are documented in [SECURITY.md](SECURITY.md). |
| Browser and privacy | Verified public HTTPS, one-year HSTS, CSP, same-origin referrer, opener and resource policies, restricted permissions, MIME protection and SRI. The hosted build allows the existing ChatGPT frame. The ordinary build restricts framing to its own origin. Worker tests verified no cross-origin grants or application cookies. The cache excludes API data. External runtime scripts and analytics are absent. |
| Input and files | Replay codes reconstruct legal moves before display. UI uses validated values or text insertion for errors. Browser game assets are allowlisted. The native importer requires a regular local file and caps reads at 4 KiB. No web upload path exists. |
| Supply chain | Lockfile policy, exact versions, disabled install scripts, pinned Actions, read-only repository permission, credential-free checkout, weekly checks and Dependabot configuration were reviewed. npm found zero reported vulnerabilities in the installed tree, verified 48 registry signatures and 17 attestations. No conclusion about undisclosed issues follows. |
| Secrets and operations | Gitleaks 8.28.0 and the local decoded-output scanner reported no findings in available Git refs, working files, embedded assets and builds. A separate scan covered the deployment mirror. No raw findings or secrets were logged. Provider credentials, retention settings, dashboards, backup policy and inaccessible GitHub history could not be inspected. |

The app does not log request bodies or credential material. Provider logs are outside this boundary. D1 pruning is bounded and opportunistic. Rows or backups may exist after access has expired. No real messages were sent and no paid service was enabled.

## 7. Before and after performance

[Original sample](audit/baseline.json) · [Release sample](audit/candidate.json)

The same loopback workload ran against 0.3.0 and 0.3.1. Chromium 156 used five fresh contexts each at 1366×860 and 375×812 with service workers blocked. The page loaded, switched to local 8×8 and played three plies including a capture. Each context then executed 24 flips and explicit garbage collection. Browser rows below are nearest-rank p75. Timings include noise from the shared machine. These are small laboratory samples with no field Core Web Vitals or real network measurement.

| Measure | 0.3.0 | 0.3.1 |
|---|---:|---:|
| JavaScript bytes | 309,699 | 107,301 |
| Asset directory bytes | 406,137 | 362,522 |
| Sum of per-file gzip bytes | 230,534 | 218,848 |
| Independent Worker bytes | 1,087,177 | 1,034,302 |
| Load event ms, desktop / phone | 541 / 545 | 446 / 445 |
| LCP ms, desktop / phone | 580 / 536 | 464 / 460 |
| CLS, desktop / phone | 0 / 0 | 0 / 0 |
| Longest measured interaction ms, desktop / phone | 264 / 208 | 128 / 240 |
| Mean scripted flip ms per run, desktop / phone | 18.83 / 23.44 | 24.58 / 19.28 |
| Post-GC JS heap MB, desktop / phone | 2.70 / 2.72 | 2.48 / 2.51 |
| Resource entries through move 3, both layouts | 6 | 8 |
| One local room creation ms | 61.34 | 164.46 |
| 30 local SQLite room reads, median / p95 ms | 3.82 / 8.86 | 4.15 / 9.77 |
| 150-ply decode and rebuild, median ms | 6.04 | 2.93 |
| Full preview reads in a 60-second mock-clock fixture | 51 | 1 |

Separating sound samples cut startup JavaScript by 65%. Two extra audio requests occurred during play. Offline installation still caches the full sound set. Layout shifts and LCP were below the requested thresholds. The Event Timing figure is the largest recorded interaction in each short run, aggregated across runs. It cannot establish field INP. The phone value exceeded 200 ms, desktop scripted flips slowed, and local API samples increased. One creation cannot establish a trend. Memory after collection was lower, but no long-duration leak study was performed. There is no measured cloud cost or large-concurrency capacity estimate. The [rules notes](audit/RULES.md) document the independent replay sample and mixed bot-search results.

## 8. UX and accessibility

Preserved the existing dark game layout, colors, illustration and quick-play controls. Added readable recovery states, correct current-mode and move semantics, stable focus on board and choices, larger difficulty and help targets, clearer coordinate contrast and wrapping of invitation details. The first screen still offers a playable position, a board-size selector, rules and an invitation. Reviewed desktop, mobile and narrow invitation captures. Verified board navigation, activation, modal dismissal, replay submission, Escape, shortcuts and touch play.

[Layout evidence](audit/layouts.json) shows **16 flagged states before and zero after**. The suite checks document and modal overflow, visible enabled button sizes and axe-core 4.14.1 A/AA rules through WCAG 2.2. Coverage includes 27 automated scans within 54 states. This does not certify WCAG conformance. VoiceOver, other screen readers, high zoom, native text scaling and physical touch ergonomics need manual review.

## 9. Automated verification and release gates

| Gate | Result |
|---|---|
| Baseline | Before edits, the independent 0.3.0 build passed 148 general tests, six Worker tests and the synthetic SQLite restore. Browser checks exposed gaps beyond the original tests. |
| 1 · Technical | Passed package and header policy, both TypeScript checks, offline HTML, iOS bundle equivalence, Pages and multiplayer builds, 185 general tests, six Worker tests, SQL restore, dependency and redacted history/build checks. |
| 2 · Rendered workflows | Passed Worker and standalone browser exercises, 197 main journey checks, 54 layout states, 27 axe scans and all dedicated offline checks. Three 404 responses and one 503 were expected. No unhandled page errors were reported in the main suite. |
| 3 · Independent rerun | Fresh non-hardlinked clone of implementation commit `23eb095`, clean lockfile install, empty databases, new browser profiles and a repeat of the full gates. Both the journey and accessibility output files matched their first pass byte for byte. Worker SHA-256 matched across checkouts. |
| Separate hosting verification | Rebuilt a disposable checkout with the [Sites patch](hosting/sites-v0.3.1.patch). Release tests, rollback drill, browser smoke and offline test passed. The delivery mirror passed its six additional checks and separate secret scan. |
| Independent review | Separate reviewers covered rules, multiplayer, offline behavior and iOS. A synthetic cross-version trial exercised 24 games, 144 read-only checks, 168 actions and 24 save round trips across old and new Workers. The old Worker read a new timeout draw. No customer data was used. |

Offline checks verified 17 cached resources, playback after a reload, missing audio repair and update activation while preserving local moves. A seven-second delayed navigation served the cached board at 3.81 seconds and 3.63 seconds on the clean run. The iOS web bridge was simulated. The native binary was not built. An independent deterministic exercise checked 2,901 replay histories and 58,005 plies. Local verification commands are in [RELEASE.md](RELEASE.md). The authored GitHub workflow has not run on GitHub.

## 10. Browser and device verification

| Environment | Evidence |
|---|---|
| Chromium 156.0.8078.79, Linux | Full gates. Layouts at 1366×860, 820×1024, 375×812, 320×568 and 812×375. Touch inputs at 375 and 820 widths with rotation. Additional rules runs at 1280, 800 and 390 widths. |
| Playwright Firefox 162.0.1 and WebKit 27.2, Linux | Each passed a smaller journey twice, including the clean checkout. Bot, Undo, rapid flip and sound inputs, Chess960, replay, puzzle hint, repeated create and join, move sync and seat reload at 1366 and 390 widths. Initial Firefox sandbox and missing WebKit library launch errors were resolved before testing. |
| Native iOS and physical devices | Blocked on Linux. Chromium tested the embedded web bundle and simulated library requests. Playwright WebKit does not establish Safari or iOS compatibility. Actual installation, physical haptics, audio quality, Apple Files and sharing remain open. |

## 11. Remaining risks

| Severity | Risk and consequence |
|---|---|
| High for an iOS release | No Xcode build, signing, Simulator run, physical test or App Store review. Do not submit this native build based solely on browser tests. |
| High for independent ownership | The requested private remote remains inaccessible. The customer-facing deployment still depends on the existing Sites project. Keep a private offline source backup. |
| Medium | Provider permission scope, backups, Time Travel retention, alerting, operating cost and distributed abuse controls are unverified. Local restore tests do not establish provider recovery. No invasive production tests or live writes were attempted. |
| Medium | A shared invitation can be claimed by its first recipient. A cleared browser can lose its seat. An unacknowledged creation can leave an inaccessible room until expiry. There is no recovery identity or dispute tooling. Closely simultaneous local writes have no transactional lock. |
| Medium | Mobile responsiveness, real-world accessibility, field latency, sustained load and Cloudflare or Blob performance need more evidence. Blob operations were exercised with controlled doubles. |
| Low | Old open tabs can retain an earlier cache until closed. Replays and saves cap at 1,024 individual turns. Historical codes retain historical rules. The draw policy is a game-specific approximation. |

## 12. Owner actions

1. Create the empty **private** `Jimmygodlight/one-knight-only` repository or grant the GitHub connection access to it if it already exists. Enable branch protection, private security reporting and push protection where available. No public source repository was used.
2. For an independent domain, connect the intended Cloudflare account and authorize a dedicated Worker and D1 binding, or connect the Vercel project and a separate private Blob store. A new origin gets separate browser saves. Plan for active invites to finish on the old address. No paid service or new account was created.
3. Before wider promotion, confirm a protected recovery point, retention and spending policies, access restrictions and aggregate error monitoring. To pursue iOS, use [the native release checklist](ios/README.md) on a Mac and an actual device.

## 13. Git and deployment

| Item | Result |
|---|---|
| Private application | Implementation commit `23eb095b90274ba77fbbfa8450946740ae736e53`. Local release tag `v0.3.1` also includes audit evidence, documentation and the optional cross-engine check. |
| GitHub | The connector returned HTTP 404 and the CLI could not resolve the private target. No GitHub push or hosted CI run. The existing public chess repository was left alone. |
| Hosted artifact | Delivery commit `561b9766b6a7ee0ed6454c812927607dc3ab3177`. Worker SHA-256 `5872e6c69538d0d902ebc111fb832ed9949cc6f64c6daa88063f5ec4fa5bb8ad`. Confirmed inside the publication archive. |
| Live status | Published Sites version **7** after verification. [Public site](https://one-knight-only-play.elated-basil-3696.chatgpt.site/) · [file comparisons and live headers](audit/public.json). All 19 static routes returned 200 and matched the candidate. Verified both SRI digests, manifest, CSP and service worker. No live match was created or read. |
| Rollback | Previous compatible version **6** remains the code rollback target. Preserve the current database and binding. The [rollback guide](RELEASE.md) records the previous digest, downgrade caveats and recovery process. No live rollback or restore was performed. |

## 14. Recommended next improvements and readiness

Prioritize ownership and operational recovery, then device testing. Profile the slowest phone interactions and measure production-like latency with consent and aggregate metrics. Validate screen-reader use during timed play and promotion. Rehearse recovery on a disposable provider database before attracting more players.

| Area | Assessment | Evidence |
|---|---|---|
| Functionality | Ready for web | Local, puzzle, replay, bot and two-seat journeys passed. Native controls remain outside the web result. |
| Reliability | Ready with limitations | Timeouts, stale data, failed saves and offline repair covered. Real provider failover unverified. |
| Security | Ready with limitations | Defensive regressions, signed packages and scans passed. Cloud IAM, log retention and remote branch protections remain open. |
| Performance | Ready with limitations | Smaller payload and lower LCP. Phone interaction sample above 200 ms and no field INP. |
| UI/UX | Ready for web | Primary journeys, visible warnings, keyboard and responsive layouts exercised. |
| Accessibility | Ready with limitations | No automated violations in scanned views. Manual assistive technology testing outstanding. |
| Maintainability | Ready with limitations | Reproducible build, workflow, tests and docs. The main UI module remains large and remote CI is pending. |
| Production readiness | Limited public web release only | Published assets verified. Independent hosting and native release gates remain outstanding. |

**Final recommendation for the web game · READY WITH LIMITATIONS**
