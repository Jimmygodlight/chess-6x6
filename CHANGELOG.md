# Changelog

## 0.3.7 · Board and navigation

- Give the board more room, add a collapsible desktop menu and keep the compact header on phones. Use Grove for new players and retain saved themes.
- Update the original piece artwork, jump banner and move controls. Keep the highlighted move in view on rotation and long histories inside the panel.
- Group captures by piece type and show the material lead for the position under review. Keep promotions, en passant, special jumps and Chess960 castling accurate.
- Run responsive layout checks in the existing automated browser suite. Refresh the offline iOS board for build 8. No room, account or replay migration is required.
- Pin Miniflare’s development dependency `ws` to 8.23.4 to address the denial-of-service advisories for 8.23.1. Revisit the override when Miniflare updates its pin.

## 0.3.6 · Mobile play and replay controls

- Fit the board and both clocks on landscape phones. Keep all four promotion choices accessible on narrow screens.
- Add Watch and Pause to shared replays. Pause on manual review, opening a dialog or hiding the tab. Add keyboard shortcuts for the ends of a row and the start and end of a game.
- Preserve a queued premove when reselecting the current move. Label conditional recaptures and restore keyboard focus when the move list updates.
- Show connection guidance during invite setup and warn about running clocks before opening a replay. Keep an open share dialog intact when a rematch is offered. Remove stale retry controls for expired invites.
- Protect a pending seat claim across tabs and delayed replies. Check invitation settings, clock samples and finished results for consistency across updates.
- Reduce the bot’s work on quiet positions while keeping the search limits and rules. Update the bundled iOS board to build 7. Existing games, rooms and replay links need no migration.

## 0.3.5 · Privacy and security

- Publish a shared privacy policy in Settings, before creating or joining a game and at `/privacy.html` on deployed web builds. Include it offline and in iOS build 6.
- Explain browser storage, room access, sharing, cleanup and provider retention. Restrict room request referrers to the origin.
- Verify reading the policy leaves a pending invitation, time control and saved settings intact. No room migration or change to existing games.
- Reject public room IDs used as seat keys and inconsistent stored status fields. Check cross-room access, forged state, repeated actions, safe database binding and restricted routes.
- Limit replay inputs, validate opened native files and filter replay names. Protect public builds against accidental environment exposure and add a tested local Git hook for sensitive filenames. See the [security review](SECURITY-0.3.5.md).

## 0.3.4 · Host time controls

- Keep untimed play as the default. Add 1 minute, 3 minutes, 5 + 3 and 15 + 10, plus custom time and increment. Keep the invite button in view on short screens.
- Show both players the time control before joining and tenths in the final seconds. Validate the host's selection on the server and preserve it through reconnects and rematches.
- Clear the checkmated king's tilt on undo and history navigation. Keep it when flipping the mated board. Refresh the offline iOS board for build 5.
- Existing rooms need no migration. Read the [downgrade guidance](RELEASE.md#time-controls-in-034) before rolling back a server with new timed rooms.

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
