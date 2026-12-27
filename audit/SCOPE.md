# Application discovery and trust boundaries

## Delivery and user flows

This is one document served at `/` with `/index.html` as an alias. There are four web modes. Opening the standalone HTML starts the local game. The static and multiplayer editions add offline installation. Only the multiplayer build exposes room controls and the API. Native iOS bundles the offline board and exposes one library entry to JavaScript. The installation uses the origin and relative assets. The live site is at its root. The earlier workspace preview path is not a permanent public route.

| Surface | Entry, state and exit |
|---|---|
| Game | Brand or Play, new game and bot levels, rules, optional clock in online setup, jump mode, move list, player cards, capture tray, flip, annotations, Undo, resign, promotion, end result and rematch |
| Puzzles | Puzzles tab, daily UTC choice, seven numbered problems, attempts, hint, answer, solved history, next, reset and return to saved play |
| Replay | Share, copy, Settings import or URL fragments v1 through v4. History, Back, Forward, continue from selected ply with replacement confirmation and return to local game |
| Online | Online tab, Play a friend or new game shortcut, setup, invitation or resume, join, waiting, full or expired link, board, timed play, premove, status, history, draw negotiation, resignation, rematch, leave or return. Room fragments contain a random identifier only |
| Shared controls | How to play, audio, settings, themes, coordinates, legal markers, animations, close, Escape, backdrop and install guidance. The startup retry remains available if scripting is blocked |
| iOS | Offline WKWebView, bridge, SwiftUI replay library, local Files import and export, name, save, reopen, paste, sharing, haptics, confirmed removal, errors and startup retry. See [native checklist](IOS.md) |

The [interaction register](CONTROLS.md) covers the exercised paths including conditional buttons, changing labels, fields and shortcuts. Generated buttons reuse the same handlers. There is no separate user profile, registration, password, recovery, sign-out, dashboard, search, filter, table pagination, sorting, financial flow, chart, notification service, app-wide light mode, email, analytics SDK, generative model or public upload endpoint. Palette settings apply to the board. Dates use the UTC daily puzzle index and clocks use milliseconds sampled by the server. Replay navigation is historical. The offline opponent is a bounded local chess search. It has no remote inference, personal training data or rating guarantee.

## Services, data and work in the background

- The Worker serves only enumerated public files and the room endpoint. The Pages build uses the static header policy. The alternate Vercel Node handler serves the same command protocol with a private Blob store. The test server is a loopback SQLite adapter, outside the deployment tree.
- `POST /api/room` accepts create, read, join or act. The latter covers move, draw offer or acceptance, decline, resign, rematch and cancel. Creation reserves capacity, read samples clocks and may finalize an expired game, join claims the guest seat and a revision-checked action mutates the match. The server validates moves. See [the backend register](MULTIPLAYER.md).
- D1 stores match state, revision, expiry and rate credits. Existing indexes support room keys, expiry and pruning. New games perform bounded cleanup. D1 and Blob are alternative providers. No external database connection or live record was used for testing. Rematch replaces current round history. Preserve old games by copying their replay first.
- Seats use random credentials held in browser storage or temporary memory. A browser stores the latest room pointer, per-room seat, local game, preferences and puzzle completions. Replay fragments contain rules, setup and moves. A shared invite can be claimed by the first person with that URL. The share handler uses Web Share or clipboard. Audio, icons, fonts and piece art are local.
- Timers update active clocks, dismiss notices, present effects, bound requests and monitor bot turns. A worker searches locally, with an in-page fallback. Active clients poll for moves. Service worker installation, cache health, version changes, browser visibility and storage events update local UI. Expiration enforcement is request-driven. The application has no scheduled server job. GitHub checks and Dependabot configuration include weekly jobs.
- The delivery mirror includes historical 0.2 fixtures used only for compatibility. The independent application repository is authoritative. The hosted patch adds the existing ChatGPT embedding origin and a scoped cleanup for the original root cache. The public Worker contains the playable client. It does not serve server source, tests, internal reports, deployment files or iOS assets.

## Review boundaries

Reviewed tracked sources, CI, build inputs, lockfile, deployment settings, migrations, native project, generated asset manifests and public outputs for this application. Prior exports are not additional production targets. No disconnected command was found in the final web action switch. Corrected misleading return directions for temporary seats, expired invites, classic jump rules and old offline caches. No claim is made about hidden provider settings, deleted remote history, OS sheets or the absence of all dead code.
