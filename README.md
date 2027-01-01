# Rankshift Chess · 0.3.7

[Play the existing public game (0.3.1)](https://one-knight-only-play.elated-basil-3696.chatgpt.site/) · [Hosted build and migration notes](hosting/README.md) · [Privacy policy](PRIVACY.md)

Play a friend by unlisted link, take turns on one device, challenge the built-in bot or solve a mate-in-one puzzle. The web client, game engine, two multiplayer backends and offline iOS project live in this repository. The app uses its own assets and runs without a third-party gaming account. The source is maintained in [Jimmygodlight/chess-6x6](https://github.com/Jimmygodlight/chess-6x6). Keep deployment credentials and private game data outside the repository. See [third-party notices](THIRD_PARTY.md) for the licenses covering bundled material.

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/Jimmygodlight/chess-6x6)

[Set up your own game address](CLOUDFLARE.md) with Cloudflare Workers and D1. The button creates a new deployment repository in your GitHub account. Keep **npm run build** and **npm run deploy** and select a fresh database for **DB**. The [direct deployment option](CLOUDFLARE.md#deploy-the-existing-checkout-directly) uses this repository without creating a copy.

## Start a game

| Board | Pieces per side | Options |
| --- | --- | --- |
| 6×6 | Six pawns and RBQKBR | Original compact board |
| 7×7 | Seven pawns and RBQKBNR | One knight per side |
| 8×8 | Eight pawns and RNBQKBNR | Standard lineup or any of 960 legal back ranks |

Choose **New game** or **Play a friend**, then select a board. On 8×8, choose **Chess960** for a random mirrored lineup with opposite-colour bishops and the king between the rooks. To castle in Chess960, move the king onto its rook. Standard 8×8 uses the king's destination square. Castling is available only on modern 8×8 boards.

The **Rules** menu works independently of board size and back rank.

- **Knight Shift** gives each player one special move per game. A rook, bishop or queen can jump in an L, including captures and recaptures. Lightning bolts mark destinations. The piece attacks normally after landing. An unused power never creates a passive knight attack on the king.
- **Take My Pawn** lets a player jump only on the turn immediately after losing a pawn.
- **Plain Six**, **Plain Seven** and **Classic chess** disable the special power. Conventional knights can always make their normal moves without using a power.

All new games allow double pawn openings, immediate en passant, promotion, check and mate. Promotion to a knight is available on 7×7 and 8×8. House rules include automatic draws for threefold repetition, stalemate, bare kings, a single minor piece versus king and 60 consecutive half-moves without a capture or pawn move. Multiplayer also caps matches at 1,024 half-moves. These draw rules differ from tournament chess.

## Board and controls

The desktop menu can collapse to icons. On a phone or a smaller window, use the top navigation and find **Open a replay** in Settings. **Settings → Board theme** switches between Grove, Violet, Sage and Clay. The game remembers the menu size and theme in this browser.

Captured pieces appear under the player who took them. A positive number shows the material lead in the displayed position. Pawns count for one point, knights and bishops for three, rooks for five and queens for nine. Promotions change the total. Jump powers have no point value.

## Premoves and takebacks

While your opponent thinks, tap or drag your intended reply, including a conditional capture onto a currently occupied square. A red highlight and a cancel button confirm the queue. A new premove replaces the previous one. Use **Cancel**, right-click or Escape to clear it. The client validates the single queued reply on the next position, then sends a normal move for server validation. Illegal moves, expired games and disconnects clear the queue. Premoves depend on client connectivity and polling. Your clock may run before your client sees the reply.

In local play **Undo** restores the captured piece, castling and jump rights. Against a bot it also removes the bot reply if already played. Online moves are final. A legal recapture is always allowed in a new game, subject to available powers and king safety.

## Review a game

Use **Share replay** to copy a game. Open a link directly or paste the code in **Settings → Open a replay**. Select **Watch** to play through the moves. From the end, Watch starts at the opening. **Pause**, step to another move, or switch tabs to stop playback. **Play from here** creates a local game from the displayed position. Reviewing a replay leaves your saved game intact.

With the board focused, use the arrow keys to move, **Home** and **End** to reach either edge of the row, and **Enter** or **Space** to select. Away from the board, left and right step through history. Home goes to the opening and End returns to the latest move. **F** flips the board, **J** highlights jumps and **Escape** cancels a premove.

## Online play

Choose **Play a friend → Time control** before selecting **Create game link**. Leave **Untimed** selected for a relaxed match. For a clock, pick **1 min**, **3 min**, **3 + 2**, **5 min**, **5 + 3**, **10 min**, **15 + 10** or **Custom**. For example, **5 + 3** gives each player five minutes and adds three seconds after each move. Custom games allow 1–60 whole minutes per player and 0–30 extra seconds per move.

Send the link privately. The first browser to join gets the other seat. Guests see the settings before joining. Only the host chooses the clock, and it starts when the guest joins. The display shows tenths in the final seconds. The server decides timeouts, and clocks continue during disconnects. For playtesting over slower connections, try **5 + 3** or **15 + 10** to allow for network and polling delays.

Return using the same browser and link. Draw offers, resignation and mutually accepted rematches are supported. Rematches switch colours, reset both clocks to the original time control and reroll a Chess960 start. On an updated site, reload older tabs before opening a new custom-clock invitation.

Your browser keeps a private seat key and sends it only to the game server for room requests. The server stores a room-specific hash, state and move history. Access expires after seven days without a state change. Cleanup and backup retention can take longer. Export a replay before a rematch. A replay code contains only starting rules and moves. Version 4 preserves the full setup including the Chess960 number. Older v1–v3 replays and saved games retain their original empty knight squares and non-capturing power. Start a new game for the updated rules.

## Privacy

Choose **Settings → Privacy policy** on the web, in the offline file or in the iOS app. Both players can also read the policy before creating or joining an online game. Deployed web builds serve a separate, script-free page at `/privacy.html` on the game site. The offline copy is built into the game.

The [policy](PRIVACY.md) covers browser storage, multiplayer, technical request data, sharing, deletion and contact. The game has no advertising, analytics or cross-site tracking. Each host can have separate logs and backups. Review the [release checklist](RELEASE.md#privacy-before-publication) for your deployment.

## Run locally

Use Node 24 and the locked npm dependencies. From the root run

```sh
node tools/policy.mjs
npm ci --ignore-scripts
npm run play:online
```

Open http://127.0.0.1:4174 in two separate browser profiles. SQLite is in memory by default. Set `SQLITE_PATH` to a private path for persistence. For the local game only, use `npm run dev`.

## Build and publish

| Goal | Command | Output |
| --- | --- | --- |
| Offline game | `npm run standalone` | `one-knight.html` |
| Static installable app, local modes | `npm run pages` | `pages-dist/` |
| Installable multiplayer app | `npm run multiplayer` | `pages-dist/` plus `api/room.ts` on Vercel or `worker-dist/` on Cloudflare |
| iPhone and iPad | `npm run standalone && node tools/ios.mjs` | [Offline Xcode project](ios/README.md) |

**Vercel** uses the repository root, Node 24 and [vercel.json](vercel.json). Connect a dedicated **private** Blob store to the project in the same region as the function. Use a separate store for development and previews. The Blob SDK reads provider-managed, server-only credentials. Never put these values into source files or client settings. Redeploy after connecting the store. Production visitors can play without a Vercel account when production deployment protection allows public access.

**Cloudflare** supports multiplayer via a Worker with a private D1 database bound as `DB`. For static Pages hosting, upload the contents of a fresh `npm run pages` build. Static hosting alone supports local modes only.

See [release and rollback](RELEASE.md), [security policy](SECURITY.md), [0.3.5 security review](SECURITY-0.3.5.md), [0.3.3 checks](BENCHMARKS.md) and [previous release report](RELEASE-0.3.2.md). The [iOS project](ios/README.md) bundles the offline game with native replay storage, export and haptics. The [0.3.2 unsigned simulator check](https://github.com/Jimmygodlight/chess-6x6/actions/runs/52087401698) passed on Xcode 16.4. Signing, physical device checks and App Store distribution are separate steps.

## Install and play offline

1. Open the deployed address online. In **Settings**, wait for **Ready to play offline**.
2. Choose **Install app** to start installation or see instructions for your browser. In Safari on an iPhone, choose **Share → Add to Home Screen**.
3. Launch from the new icon. The app caches its board, icons, fonts, sounds, puzzles and computer player. Open it online to get new releases. Close other tabs of the game and relaunch to finish a pending update.

The browser keeps your local game, online seat credentials and preferences for each origin. Clearing browser storage can permanently lose a seat. A new domain starts with its own save. To bring moves across, copy a replay from the original site and paste the link into **Settings → Open a replay** on the new site. Replays can be continued in local two-player mode. Clearing site data also removes the offline copy.

## Bot development

The dependency-free TypeScript rules live in [src/engine.ts](src/engine.ts). A position contains the board, side to move, variant, both jump rights, en passant target, starting layout, castling rights, legacy flag, quiet-turn count and repetition history. Use `initial("once", false, 8)` for an 8×8 game. Board indices are row-major from the top left when viewed by White. Use `square(index, p.size)` to convert an index into a coordinate. Uppercase pieces are White. `null` is an empty square.

A bot accepts a position and returns one legal move or `null` at game end. Here is a minimal example that prefers immediate mates.

```ts
import { legalMoves, outcome, play, type Move, type Position } from './src/engine.ts'

function mateFirst(p: Position): Move | null {
  const moves = legalMoves(p)
  if (outcome(p, moves)) return null
  return moves.find(m => outcome(play(p, m)) === 'mate') ?? moves[0]!
}
```

Use `play` to validate an externally supplied move. Reserve `applyLegal` for search over moves returned by `legalMoves`. Both advance the game without mutating the input. Use `captureSquare(p, move)` to find a captured piece, including one taken en passant. `notation` prints a jump as `Qc1~d3` with optional `+` for check or `#` for mate.

[src/bot.ts](src/bot.ts) uses iterative deepening and alpha-beta search. Easy, Medium and Hard have budgets of 600, 5,000 and 40,000 nodes per turn. These are search settings, without an Elo calibration. The UI normally runs the search in a web worker. Browsers that block workers use the same algorithm on the main thread.

To play a bot match, pass the White level, Black level and variant (`once`, `pawn` or `plain`) in order. The optional last argument sets the board size to 6, 7 or 8. It defaults to 6.

```sh
npm run --silent match -- easy medium once 8
```

[tools/match.ts](tools/match.ts) emits JSON with the result, move labels and a replay code. A game still running at the 256-turn experiment limit is marked unfinished. To test another bot, replace either entry in `players` with a trusted local function. The script runs in your Node process. It does not isolate third-party code.

Repeated runs with identical opponents and settings follow the same moves. For a balance study, vary opening positions, alternate colours and use independent games with human players. A working engine and valid replays alone cannot establish competitive balance.

## Saved play and recovery

This release warns when storage is unavailable. If another tab has changed your local game, the older tab pauses saving. Copy its replay before reloading. A temporary online seat stays usable only in that tab. Keep the tab open if warned. A replay preserves moves, never a seat or a clock. The local save and replay limit is 1,024 individual turns. Online games draw at that limit. A timeout against a bare king also draws.

Use the arrow keys on a focused board to choose a square and Space or Enter to select it. Outside the board, Left and Right browse history. F flips the board and J toggles special jumps. Escape cancels a selection or premove. Right-click marks a square and right-drag draws an arrow.

## Release verification

After `npm ci --ignore-scripts`, run the ordered steps in [RELEASE.md](RELEASE.md). The browser checks require Chrome or Chromium on Linux. Run `npm run test:chess` for the [move generation and premove benchmarks](BENCHMARKS.md). Run `npm run test:deployment` after the multiplayer build for an isolated Wrangler and D1 rehearsal. The journey, accessibility and offline suites use disposable loopback origins. They require no production binding. Run `npm run measure` separately on a quiet machine for the local timing report. See [interaction evidence](audit/CONTROLS.md), [room testing](audit/MULTIPLAYER.md), [rules](audit/RULES.md) and [iOS limitations](audit/IOS.md).
