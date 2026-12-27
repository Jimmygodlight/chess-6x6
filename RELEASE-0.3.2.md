# Rankshift Chess 0.3.2 · Release and security report

**READY WITH LIMITATIONS for a small web pilot.** The full source is in [Jimmygodlight/chess-6x6](https://github.com/Jimmygodlight/chess-6x6). The owner deferred Cloudflare sign-in and live deployment. The [existing public game](https://one-knight-only-play.elated-basil-3696.chatgpt.site/) remains on the earlier 0.3.1 Sites build. A new Workers address and database have not been created. No production game data was read, moved or changed for this release.

[Cloudflare setup](CLOUDFLARE.md) · [Checklist](audit/PROGRESS.md) · [Previous full audit](RELEASE-REPORT.md) · [Control register](audit/CONTROLS.md) · [Security policy](SECURITY.md)

## What changed

| Priority | Finding | Change and evidence |
| --- | --- | --- |
| High for release | Missing database configuration can leave multiplayer unavailable. A database name can refer to the wrong store. | Require a provisioned D1 identifier before remote migration, check the configuration and exercise both migrations locally. The owner still needs to verify the actual account and database. |
| Medium | The previous CLI setup depended on manually maintaining the deployment file. | Added a deploy button, an ID-free public configuration, an ignored direct-deployment file, pinned tools, dry run, synthetic multiplayer test and a guide for rollback and account selection. |
| Medium | Native compilation and file loading were untested on Apple tooling. | Added a read-only macOS simulator workflow with an isolated device and a test-only build flag. See the result below. |
| Low | Replacing controls during board updates could lose focus. Early sound setup added work when opening a dialog. | Keep unchanged elements, avoid unrelated updates when flipping, defer optional audio setup where supported and test the visible controls and focus. |

A signed-out HTTPS request to the existing game returned 200 and matched the recorded 0.3.1 HTML digest. The rules, replay format and database schema remain unchanged. The [0.3.1 report](RELEASE-REPORT.md) records earlier gameplay and security fixes by severity. The deployment work introduces no new end-user screen. One page covers four main modes, with online play, settings, game setup, installation and recovery dialogs. See the [feature map](audit/SCOPE.md) and [native inventory](audit/IOS.md).

## Verification

- A fresh installation from the lockfile passed **187 tests plus 6 Worker checks**. Independent checkouts produced the same Worker SHA-256, `1111e28bc55deec9aceacfbc70a1667a2a8b07b3cf763ba7102cd492761b7b7b`. The [GitHub Actions web run](https://github.com/Jimmygodlight/chess-6x6/actions/runs/52087401730) passed on the release code.
- Chromium passed **197 of 197 interaction paths in 35 areas**, including expected 404 and 503 recovery cases. The journeys observed 85 distinct control identifiers. With the additional web inputs and bridge checks, the existing inventory covers 91 web controls and one iOS-only web entry. All 92 passed at their stated web or simulated bridge boundaries. The separate 22 native controls have no individual end-to-end result. Count them as blocked for that assessment, with zero recorded control failures.
- Chromium checked 54 rendered layouts and 27 axe scans with zero reported failures. The offline test verified 17 cached resources, saved play, cache repair, release changes and simulated installation. These checks cannot establish full accessibility or actual device installation.
- Firefox 162.0.1 and WebKit 27.2 passed bot play, undo, rapid input, Chess960, replay, puzzles, two-seat play, move synchronization and refresh. Firefox initially failed to start under the restricted runner. Both engines passed on a retry with isolated browser profiles. WebKit on Linux does not cover Safari on a physical iPhone.
- The [macOS simulator run](https://github.com/Jimmygodlight/chess-6x6/actions/runs/52087401698) **passed**. Xcode 16.4 compiled the unsigned app and launched it on a new iPhone simulator. WebKit loaded the bundled file, played a2–a3, undid it and opened Chess960 position 518. This covers the native startup and replay integration. Manual device and native control coverage remain open.
- The local Worker and D1 test covered the page and framing policy, two seats, en passant, reload and draw agreement. A second local migration run had no remaining work. The SQLite restore test preserved both seats, standard and Chess960 starts and replayed committed turns. Cloudflare dry runs showed only the intended D1 binding and a 633.93 KiB compressed upload. An empty ID stopped the preflight and a synthetic provisioned configuration passed it. No real database or provider rollback was exercised.

## Security and operations

The review used the existing OWASP ASVS and Top 10 checks for authorization, input validation, storage isolation, security headers, privacy and dependency integrity. Server checks still enforce room-specific seat credentials, move legality, revision conflicts, expiry, quotas and bounded JSON. Live room data and credentials are outside the public source. Logs, database exports and private development history are excluded. The game has no password system, login cookies, payment processor or server upload form.

The npm audit reported zero known vulnerabilities. Registry signatures verified for 90 packages and attestations for 40. The redacted scanner found no matches in accessible Git history, current files and decoded release assets. Neither result guarantees an absence of vulnerabilities or undetected secrets. The read-only CI workflows hold no Cloudflare or Apple credentials. The owner should protect the connected production branch, review deployment changes and restrict provider access to the one required project.

## Performance and interaction

The same local Chromium workload ran five times per viewport in each set. Values below are p75 milliseconds. The prototype carried the earlier package label while testing the new UI. See [before](audit/0.3.2-before.json), [prototype](audit/0.3.2-prototype.json) and [release](audit/0.3.2-release.json).

| Measure | 0.3.1 | Updated prototype | 0.3.2 rerun |
| --- | ---: | ---: | ---: |
| Desktop longest observed input | 440 | 168 | 176 |
| Phone viewport longest observed input | 304 | 280 | 168 |
| Desktop board flip | 29.59 | 22.23 | 19.77 |
| Phone viewport board flip | 25.18 | 22.28 | 18.39 |
| Desktop largest contentful paint | 664 | 620 | 768 |
| Phone viewport largest contentful paint | 572 | 880 | 416 |

Board flips were faster in both updated samples. Paint times varied substantially in the shared environment. One phone sample remained above 200 ms for inputs. The release's local room-read p95 was 10.54 ms across 30 reads. These are lab samples. Field INP, network latency, production capacity and real-device battery use remain unmeasured.

## Release status and outstanding risks

- **High for cutover** — Cloudflare deployment is deferred. The owner must [start the deployment](CLOUDFLARE.md), verify account ownership and review the generated repository and production settings. Finish old rooms on the old origin. Use replay export for moves. Seats and local storage stay on their original host.
- **Medium** — Validate the eventual live HTTPS address, caching and two-seat behavior, provider recovery and quotas before broader distribution. D1 storage retention and provider logs depend on the selected account. Monitor aggregate errors and capacity without recording room links or tokens.
- **Medium for iOS** — Complete physical-device checks, the native UI inventory, VoiceOver, haptics, file handling, signing and privacy review before attempting App Store distribution.
- **Low for the pilot** — Collect representative device timings and watch regressions. The optional direct deployment uses the original repository. If using the button, merge reviewed changes into the new connected repository for subsequent releases.

The original README commit is preserved. [1a4ef75](https://github.com/Jimmygodlight/chess-6x6/commit/1a4ef75) imported 0.3.1, [aa40bd8](https://github.com/Jimmygodlight/chess-6x6/commit/aa40bd8) documented public source ownership and [defae8f](https://github.com/Jimmygodlight/chess-6x6/commit/defae8f) introduced the 0.3.2 deployment, interface and CI changes. [2341d4a](https://github.com/Jimmygodlight/chess-6x6/commit/2341d4a) added the deployment button and release guide.

| Area | Assessment |
| --- | --- |
| Functionality | Ready for a web pilot. All exercised gameplay paths passed. |
| Reliability | Local recovery and sync passed. Provider recovery remains untested. |
| Security | Suitable for a limited pilot after the owner confirms deployment permissions and isolation. |
| Performance | Improved in lab samples. Real player latency is unknown. |
| UI and UX | Web journeys passed, including focused controls and smaller layouts. |
| Accessibility | Automated checks passed. Manual assistive technology testing remains open. |
| Maintainability | Pinned builds, checks and recovery instructions are in the owner repository. |
| Production readiness | Ready with limitations for web. Independent hosting and App Store release are pending. |
