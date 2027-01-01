# Rankshift Chess for iPhone and iPad

Open [Rankshift.xcodeproj](Rankshift.xcodeproj) in Xcode 16 or later. Select **Rankshift**, choose an iPhone or iPad simulator running iOS 16 or later, then press **Run**. The project includes the game, icon, fonts, sound effects, computer opponent and third-party notices. It needs no package downloads, development server, account or network connection to play.

| Setting | Value |
| --- | --- |
| Display name | Rankshift Chess |
| Bundle identifier | `com.jimmygodlight.rankshiftchess` |
| Version | 0.3.7, build 8 |
| Platforms | iPhone and iPad, iOS 16 or later |
| Signing | No team selected or credentials included |

## Play and share

- Use **New game** to challenge the computer or play two people on one device. **Puzzles** opens the daily challenge and practice set.
- Choose **Share replay** in move history or at the end of a game. Use the native share sheet to send a replay code, **Save to Files** to export a `.rankshift` file, or give the game a name and **Save to library**.
- Open **Settings → Replay library & haptics** to revisit up to 100 saved games, browse Files, paste a replay code or link, or turn move feedback on or off. Swipe left or use the game’s menu, then confirm removal. Replay links are parsed locally. The app never follows the link.
- Open a `.rankshift` document from Files to review a game. The app validates its moves. The current local game stays available under **Play**. Choosing **Play from here** can replace it after confirmation.

A replay file is plain UTF-8 text containing one game code. Use a regular .rankshift file of at most 4 KiB containing one code. Paste a code or HTTP(S) replay link in the replay library to import it directly. The app checks the code locally and never opens the URL. Only the rule set, starting position and moves travel with the code. Older games and current standard and Chess960 codes are supported. A room invitation is separate from a replay.

## How it runs

SwiftUI presents the game and native replay library. WebKit opens the bundled [Board.html](Rankshift/Board.html) with read access limited to that file. The navigation delegate allows only this document, and the document policy restricts scripts and styles by digest and denies network connections. An isolated WebKit script handles replay actions and haptic events. Native input is passed as a value to the existing replay importer.

The game uses persistent WebKit storage for local play, puzzles and preferences. The native library and haptic preference use app-specific user defaults. The app has no analytics, sign-in, tracking or multiplayer service. The included privacy manifest declares the use of app-specific defaults. Uninstalling the app may remove local data. Export games to Files to keep separate copies.

## Privacy

**Settings → Privacy policy** opens the bundled [privacy policy](../PRIVACY.md) without a network request. The iOS app processes gameplay locally. Its privacy manifest declares no tracking or collected data and records the use of app-specific defaults. The multiplayer section applies to the hosted web game. Before App Store submission, provide an operator contact and a public, stable HTTPS policy URL, verify the URL opens without sign-in, and confirm App Privacy answers against the final signed build and any added services.

## Refresh the game after changing web code

From the repository root, use Node 24 and the locked dependencies. The first command installs them for a fresh checkout.

```sh
npm ci --ignore-scripts
npm run standalone
node tools/ios.mjs
node tools/ios.mjs --check
```

Include the refreshed `ios/Rankshift/Board.html` with game changes. The copy is byte-for-byte identical to the standalone build. Verification checks the target, version, resource references, replay patterns, icon and offline policy hashes. Without a standalone file in the repository root, `--check` checks the bundled resource alone. The original app icon artwork is [AppIcon.svg](AppIcon.svg).

On Linux with Chrome or Chromium present, this additional test exercises the actual offline board with simulated native messages, including a bot turn, haptic event, replay export, old and new imports and rejection of an illegal move.

```sh
node tools/ios.mjs --check --browser
```

## Verify with Apple tools

The [iOS simulator workflow](../.github/workflows/ios.yml) checks changes to the iOS project on a standard GitHub-hosted Mac. Run `bash tools/ios-smoke.sh` from the repository root on a Mac with an available iPhone simulator to reproduce it. The script creates a temporary simulator, builds the unsigned app, launches it and requires the bundled file to render 36 squares, play a2–a3, undo the move and open an eight-file Chess960 replay. Only this simulator build enables the test code. The script deletes its own temporary simulator on exit. It does not sign or publish the app.

To run only the unsigned simulator build, use the following command.

```sh
xcodebuild -project ios/Rankshift.xcodeproj -scheme Rankshift \
  -configuration Debug -destination 'generic/platform=iOS Simulator' \
  -derivedDataPath ios/DerivedData CODE_SIGNING_ALLOWED=NO build
```

Before distribution, test on an iPhone and iPad in airplane mode. Check rotation, a bot reply, two-player play, a puzzle, app relaunch, a saved replay, sharing and reopening a file. Check haptics on a supported physical device. The Linux check only simulates the native bridge.

For a device build, select your own team under **Signing & Capabilities** and verify the bundle identifier is available to that team. App Store distribution also needs a signed archive, a store listing, privacy disclosures and Apple review. This project includes no signing identities or provisioning profiles.

## Recovery checks for version 0.3.7

- If a board fails to load within 15 seconds, use **Try again**. A WebKit process exit retries automatically once within a 30-second window.
- Opening a replay from Files can be cancelled. A 15-second deadline dismisses a stuck import. A late result must never replace a newer selection.
- Try saving the same game twice and opening previously saved games after relaunch. Check **Remove** and **Cancel** before confirming a deletion. If the library is unreadable, it stays protected against replacement. Use **Save to Files** to keep new games.
- Check the library on a narrow iPhone and in iPad split view with VoiceOver and large text. Verify settings, naming, the saved game menu, native sharing, file export, import errors and the haptics toggle. These checks require Apple tools. Chromium can exercise the JavaScript bridge and the game but cannot verify native presentation, persistence or haptic hardware.
