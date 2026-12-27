# Changelog

## 0.3.3 · Deployment safeguards and offline updates

- Use one validated Wrangler configuration for the full release. Stop on declined confirmation, conflicting targets, incomplete D1 migrations or missing game tables.
- Keep the update notice visible when a service worker finishes installing after startup, even if the prior worker replies late. Preserve active tabs and saves.
- Exercise deployment with a disposable D1 database. Expand legal move, Chess960, en passant, online cancellation and premove tests. No change to game rules or database schema.
- Refresh the Xcode version to build 4. The bundled offline board is unchanged.

## 0.3.2 · Owner deployment and iOS build 3

- Added a Cloudflare deploy button, a dedicated D1 configuration check, a local Worker multiplayer test and a dry run. No new schema migration, player account or service key.
- Preserved keyboard focus on unchanged controls, skipped redundant board updates and deferred optional sound setup when opening dialogs.
- Added a macOS workflow to build and launch the unsigned iOS app in an iPhone simulator, move a pawn, undo and open a Chess960 replay.

## 0.3.1 · Web, offline and iOS build 2

- Fixed en passant premove paths, special power restrictions in legacy games, impossible castling suggestions, stale resignations and bare-king timeouts. Preserved all replay generations.
- Added bot recovery, actionable storage warnings, cross-tab local save checks and replay navigation. Updated accessible board labels, focus behavior, color contrast, small targets and invite layout.
- Bounded stalled room requests, validated stored state and live transitions, stopped unnecessary polling of full rooms, recovered seats across tabs and handled expired links.
- Separated hosted audio from startup JavaScript. Scoped offline caches, added repair and update guidance and kept embedded offline sound.
- Added iOS startup and import safeguards and library write checks. Native Apple execution remains pending.
- Added Chromium interaction, accessibility, responsive, offline and performance runners. Expanded defensive regression coverage. No schema migration.

## 0.3.0

First independent source release with three board sizes, Chess960, online seats, replays, premoves and offline play.
