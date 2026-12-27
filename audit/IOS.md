# Rankshift Chess 0.3.1 build 2 · iOS control audit

**Scope and count.** The iOS app has 22 distinct native control or action paths below. All 22 are blocked for native execution because this Linux host has no Xcode, Apple simulator or device. No SwiftUI control is counted as a native pass. The web game's controls belong to the main interaction inventory. Two JavaScript handoffs are listed separately to avoid double-counting the web Share button or mistaking a simulated bridge for iOS execution. Only the Replay library button is an extra iOS-specific DOM control.

**Methods.** S means inspection of the SwiftUI, WebKit and plist sources. C means offline Chromium with the actual self-contained game and a simulated message handler. Run `node tools/ios.mjs --check --browser` after syncing the release. An Apple build and interactive retest remain necessary even for controls covered in C. All native handoffs and data are local. No messages were sent to people or external services.

| ID and page | Control or action | Expected result | Actual result | Method | Status | Fix or safeguard | Retest |
|---|---|---|---|---|---|---|---|
| I01 Startup | Try again | Restart a failed board load | Failure view is wired to a new navigation | S | Blocked | 15 s deadline, stale navigation checks and bounded automatic crash recovery | Apple pending |
| I02 Files | Open an associated .rankshift document | Review a valid local game without replacing active play | Viewer registration and local read path present | S, C for downstream game only | Blocked | Require a regular local file, check every chunk against 4 KiB and reject stale reads | Importer simulation passed, Apple pending |
| I03 File import | Cancel progress | Stop waiting and ignore a late file result | Import identity invalidated in source | S | Blocked | Cancel control and 15 s deadline added | Apple pending |
| I04 File import | Error alert OK | Return to usable board | Alert dismissal present | S | Blocked | Fixed local guidance without exposing file paths | Apple pending |
| I05 Current replay | Share replay code | Present the iOS sheet with the code alone | Native ShareLink receives a validated fragment in source | S, C for code only | Blocked | Keep fragment-only transfer | Code round trip passed, Apple pending |
| I06 Current replay | Save to Files | Export UTF-8 .rankshift file | File exporter wired to the current code | S | Blocked | Dismissal no longer treated as a file error | Apple pending |
| I07 Current replay | Name field | Accept a short name or supply a dated default | Name limits in source | S | Blocked | Reflect 60-character limit during editing | Apple pending |
| I08 Current replay | Save to library | Persist once, handle retries, capacity and malformed data | Save path inspected, storage unavailable for execution | S | Blocked | Reject duplicates and more than 100 records, protect unreadable or changed data, check writeback | Apple pending |
| I09 Open a replay | Paste code or link | Validate the fragment without following a URL | Native header expression matched v1–4 examples in Node | S, pattern ported to Node | Blocked | Bounded input and legal-move validation in bundled engine | Header fixtures passed, Apple pending |
| I10 Open a replay | Review moves | Load valid code, reject illegal moves, keep previous play | Simulated importer opened valid codes and rejected illegal input | S, C downstream | Blocked | Cancel obsolete file operation before opening manual selection | C passed, Apple pending |
| I11 Open a replay | Browse Files and select | Open picker restricted to replay type | Document type and completion route present | S | Blocked | Local document checks and timeout | Apple pending |
| I12 Open a replay | Cancel picker | Remain in library without spurious errors | Cancellation handling present | S | Blocked | Ignore user-cancelled results | Apple pending |
| I13 Saved games | Tap replay | Review saved moves | Row action routes through same checked importer | S, C downstream | Blocked | Duplicate record IDs filtered, unreadable data retained | C passed, Apple pending |
| I14 Saved games | Options menu | Identify the correct saved replay and show actions | Label includes the game name | S | Blocked | Added game-specific accessible label and removal path | Apple pending |
| I15 Saved games | Share saved replay | Share only the selected game code | Menu uses selected entry in source | S | Blocked | Keep names and dates out of exports | Apple pending |
| I16 Saved games | Save saved replay to Files | Export the selected entry | Reuses common exporter in source | S | Blocked | User cancellation handled | Apple pending |
| I17 Saved games | Remove via menu or swipe | Ask before removing an entry | Both paths lead to one confirmation | S | Blocked | Full-swipe deletion disabled, menu alternative added | Apple pending |
| I18 Saved games | Confirm removal | Delete only the named replay | Writes by replay ID and checks stored snapshot | S | Blocked | Replaced unchecked index deletion | Apple pending |
| I19 Saved games | Cancel removal | Preserve saved data | Cancels with no write in source | S | Blocked | Explicit cancel path | Apple pending |
| I20 Library | Move haptics toggle | Persist setting and apply on supported hardware | JS emitted move messages, hardware untouched | S, C for event | Blocked | Ignore messages while presenting a sheet or importing | C passed, Apple pending |
| I21 Library | Done or drag sheet down | Return to board without changing moves | Dismissal action and sheet affordance present | S | Blocked | Retained native dismissal | Apple pending |
| I22 Library | File error alert OK | Dismiss error and allow a retry | Fixed message and cancel action in source | S | Blocked | Avoid alerts on normal cancellation | Apple pending |

## Isolated browser evidence

| Page and action | Expected | Actual | Method | Status | Fix or safeguard | Retest |
|---|---|---|---|---|---|---|
| Settings → Replay library & haptics | Exactly one reachable entry per opening, close dialog and post a request | Three openings emitted three library events at 320×568, 1024×768 and 390×844, including Enter at tablet width | C | Pass for JS only | Added size, repeat, overflow and keyboard assertions | Native sheet pending |
| Move history → Share replay | Post a game code, with haptic events on moves | Bot and local Chess960 games produced legal two-ply codes. Old and modern codes reopened and an illegal move showed an error. Prior game retained | C | Pass for JS only | Added checks for restored play and console errors | Native share sheet pending |

Native build instructions and the manual recovery checks are in `ios/README.md`. Remaining risks include Swift compilation, Apple WebKit storage and process behavior, physical haptics, VoiceOver, large text, Files interoperability and App Store signing and review. No production deployment was exercised.
