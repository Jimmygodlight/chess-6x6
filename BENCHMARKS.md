# Rankshift Chess 0.3.3 verification

This release addresses the high and medium findings on Cloudflare target selection, cancelled migrations and late offline updates. The [deployment guide](CLOUDFLARE.md) covers ownership, rollout and recovery. Both review fixes for Cloudflare run before upload. The previous code returned success when an operator declined migrations and could load a different config file during publication.

## Release scenarios

| Scenario | Passing condition | Reproduction |
| --- | --- | --- |
| Conflicting Worker configuration | Explicit config survives a conflicting `wrangler.json` and a generated redirect. A conflicting environment override or changed D1 ID stops publication. | `node --test test/deploy.test.mjs` and `npm run test:deployment` |
| No consent or incomplete D1 | Decline stops before migration. A successful process exit with missing schema cannot upload. A completed upgrade and a retry each reach the simulated upload once. | Same commands above |
| Delayed offline updates | An open tab and a tab opened mid-install display the update notice without reload. Late cache responses and timeouts cannot overwrite it. Closing all tabs activates the update and preserves the saved game. | `node --test test/install.test.ts test/service-worker.test.ts` and `npm run test:offline` |
| Online play | A queued capture can be cancelled, requeued and played exactly once. Both seats agree after the pawn double push and en passant. An illegal queued reply clears. Refresh retains the correct seat. | `npm run test:browser` |
| Classic and Chess960 | Legal moves, special captures, promotions, checkmates and castling agree with reference counts and placement rules. | `npm run test:chess` |

Run `npm ci --ignore-scripts`, `npm run standalone` and `npm run multiplayer` before the browser and deployment checks. Use a Linux host with Chromium. The deployment rehearsal uses the pinned Wrangler CLI against disposable local D1 storage. It intercepts the final upload. The web tests use isolated contexts and synthetic games. Neither suite connects to a live opponent or changes a production database.

## Chess.com and Lichess comparison scope

The tests use familiar online chess tasks as usability benchmarks. For the Chess.com-style premove flow, queue while the opponent thinks, cancel by right-click, execute a legal conditional capture, discard an illegal one and resume after refresh. Chess.com returned HTTP 403 for its reference pages and public puzzle request in this environment. These cases test Rankshift behavior locally. No live-service performance, rating or feature parity is claimed.

The [Lichess Chess960 rules](https://lichess.org/variant/chess960) specify king-to-rook input and standard final king and rook squares. The [Lichess FAQ](https://lichess.org/faq) describes the immediate en passant reply. The suite checks the full range of 960 layouts, including stationary kings or rooks and swaps. In 162 layouts a castle is possible immediately. The test validates 3,288 queued Black castles across every legal White opening from those layouts.

Rankshift has one queued reply, polling-based online clocks, custom draw rules, special jumps and smaller board variants. Reference chess comparisons use plain 8×8 positions. The suite tests house rules separately. There is no published Chess.com or Lichess pass threshold for the deployment or offline-update checks.

## Legal move benchmarks

[Standard perft reference positions](https://www.chessprogramming.org/Perft_Results) give the number of possible paths after a fixed number of half-moves. The tests check every intermediate depth through the following totals.

| Position | Depth | Expected leaf count |
| --- | ---: | ---: |
| 1 · Initial position | 4 | 197,281 |
| 2 · Kiwipete | 3 | 97,862 |
| 3 · Rook and pawn ending | 4 | 43,238 |
| 4 · Castling and promotion | 3 | 9,467 |
| 5 | 3 | 62,379 |
| 6 | 3 | 89,890 |

The first three repeated runs each passed 104 targeted checks across chess, premoves, deployment, service workers and installation. The expanded suite checks 4,019 eligible replies in positions 3–6. A square currently occupied by a king is excluded from premoves. A legal move to a square vacated by a king may therefore require manual input.

## Independent rules comparison

A separate test-only installation of [chessops](https://github.com/niklasf/chessops) 0.15.2 provides legal moves and check status. It is outside the game dependency tree. To repeat on Node 24 from the repository root, use a fresh temporary directory.

```sh
fixture=$(mktemp -d)
npm install --prefix "$fixture" --save-exact --ignore-scripts --no-fund chessops@0.15.2
npm audit --prefix "$fixture" signatures
node tools/compare-moves.mjs "$fixture"
```

Each seeded run starts 40 standard lines and one line from each Chess960 layout. Both engines receive the same starting placement. The comparator normalizes castling to the rook square, checks all legal destinations and promotions, and compares check status at each position. It prefers some castles and promotions to exercise unusual paths. The comparison continues past custom draws and stops at a depth limit or a position without legal moves.

| Seed | Positions sampled | Legal moves compared | Castles played | Promotions played |
| ---: | ---: | ---: | ---: | ---: |
| 2027 | 26,955 | 741,308 | 882 | 22 |
| 7182 | 26,856 | 736,522 | 884 | 20 |
| 30033 | 27,026 | 740,356 | 832 | 12 |
| Total | 80,837 | 2,218,186 | 2,598 | 54 |

The repeated comparison produced the same totals with zero mismatches. These are sampled positions, including repeats. The checks do not prove correctness in every position. Live account permissions, Cloudflare deployment and recovery, field latency, physical devices, signing and App Store distribution still need separate verification. The low-priority tilted king when stepping back from mate remains outside the scope of this release.
