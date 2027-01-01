# Rankshift Chess release guide

## Verify a release

Use a trusted, full checkout on Linux with Node 24, npm 11, Python 3, Git and Chromium. Run the [redacted secret scan](SECURITY.md#automated-checks) before installation and again on the final checkout and artifacts. The release gate is

```sh
node tools/policy.mjs
npm ci --ignore-scripts --no-audit --no-fund
npm run audit:dependencies
npm run standalone
node tools/ios.mjs --check --browser
npm run pages
npm run release:check
npm run check:cloudflare
node tools/check-cloudflare.mjs
npm run test:deployment
npm run test:ui
git diff --check
```

The last web build selects multiplayer. Keep a separate copy of the earlier Pages output for a static site. Check the version and SHA-256 manifest before distributing archives. Rebuild and review generated files after changes. Publish only the reviewed release tree. Keep local Git backups, credentials, logs and game data private.

### Layout checks

Run `npm run multiplayer` and then `npm run test:layout` for a focused check. The full `npm run test:ui` suite also runs this test on pull requests, pushes to main and the weekly GitHub workflow. It opens a disposable game, checks the default palette and the visible area of each square, then plays a 31-ply line and reviews it across six viewport sizes.

When changing the navigation breakpoint, verify the expanded and collapsed menu, both player bars and the actions at either side of the boundary. Include a phone rotation with a selected move in a long history. Update test expectations only for intentional design changes.

## Privacy before publication

- Check [PRIVACY.md](PRIVACY.md) against the deployed provider, actual logs, retention, backups and processing locations. Publish the operator's identity and a monitored private contact for privacy requests. The default notice directs players to the operator through their invitation contact. Never ask for seat keys or post private links in GitHub issues.
- Update the notice and date when data practices change. Use a single title, second-level headings and plain paragraphs. Rebuild the web and offline editions and refresh the iOS resource. Browser tests cover policy access before an invite or join, while offline and in the iOS bridge. The Worker test compares the public page against the same source.
- Verify that the deployed `/privacy.html` opens over HTTPS without sign-in or JavaScript. Check the hosting layer for added trackers, cookies and logs. Limit access to operational data and handle privacy requests through a private channel. Match store disclosures to the actual binary and its providers.

## Publish under the owner's accounts

The canonical public repository is [Jimmygodlight/chess-6x6](https://github.com/Jimmygodlight/chess-6x6). The owner approved publishing the full release source after the 0.3.1 audit. Repository visibility and live room access are separate. Keep provider credentials, deployment state, database exports and unreviewed development history outside the public tree. Require the security workflow to pass on future changes. Keep production credentials and approvals separate from pull request builds.

### Vercel

1. Select the owner's team. Create a project for the repository root with framework preset **Other** and Node 24. Keep deployment source private. Use the install and build commands in `vercel.json`. Do not expose development environment variables to public clients.
2. Provision a **private** Blob store for the game in iad1. Connect it only to the intended environment of that project. Use an independent store for previews. Do not connect untrusted branches to production data. Confirm the function has provider-managed access, without copying secret values into files.
3. Build a preview and test with two fresh browser profiles. Verify that a direct visit returns the game, new links are unlisted, both seats agree on the Chess960 number, a legal move syncs, and browser refresh restores the correct side. Check CSP, cache headers and offline startup. Confirm the store supports conditional writes, uncached reads, TTL and expected request volume.
4. Record the current production deployment ID and storage recovery point, if any. Promote the tested revision only after authorization and repeat the basic loading check. Production visitors should not need a Vercel login. Keep preview and source protection enabled.

### Cloudflare Workers and D1

Follow the [account setup and deployment instructions](CLOUDFLARE.md). The public `wrangler.jsonc` is a template without a database ID. Cloudflare can provision it in a new repository, or an owner can keep a local ignored `wrangler.owner.jsonc` for direct deployment. The current release makes no schema changes to an existing 0.3.1 database. A fresh database needs both migrations.

Run the dry run and local D1 tests after the multiplayer build. The deployment rehearsal redirects migrations to temporary local storage and intercepts the final upload. A failed or cancelled deployment must leave the last working Worker in place. Confirm the Worker exposes one D1 binding, the target database is dedicated to this game and the account belongs to the owner. For subsequent releases, record a tested recovery point and confirm migration compatibility with the rollback version. The GitHub test workflows have no production deployment privileges.

## Recovery and rollback

- For a failed preview, discard it without changing production. For a bad live build, stop promotion and restore the last known good compatible deployment using the provider's deployment history. Recheck the board and unlisted link flow with disposable data. Reopen tabs to activate the previous service worker.
- Version 0.3.0 is the first independent release. There is no pre-existing compatible deployment on a new account. A safe fallback for a first launch is the static build for local play with new online games temporarily disabled. Keep the original site and database separate. Older game engines cannot interpret v4 positions.
- Preserve stored rooms before rollback. Retain a protected, time-limited snapshot or provider recovery point with access restricted to the owner. A Blob export must preserve object paths, timestamps, state and expiry, including the global counter. Stage it in an isolated private store. Use a separate D1 database for a D1 restoration. Check revisions, seat isolation, expiry and replay validation before considering an approved cutover. Never extend expired access or overwrite newer moves with an old snapshot.
- The local check `npm run check:rollback` tests a SQLite backup, restore and replay of known committed actions using synthetic games on the current schema. It does not restore provider data. There is no automatic player-facing recovery of lost browser seat credentials. A live storage restoration, deletion or traffic switch needs the owner's approval.

### Time controls in 0.3.4

Deploy the client and server together. The schema and storage keys are unchanged. This release accepts all previous time controls. Verify untimed play and a new custom clock with two clean browser profiles. Check both invite previews, timer start on join, the increment, reload and rematch. Older cached clients may need a reload to accept a new clock.

Before a downgrade, confirm whether any active rooms use controls outside the old list of untimed, 3 + 2, 5 minutes and 10 minutes. Older clients and servers cannot open those rooms. Prefer a forward fix that keeps the new clock parser, or wait for those games to finish and expire before rolling back. Preserve the current database. The local recovery test checks a custom-clock room alongside an untimed game on the current server.

### Upgrade and downgrade between 0.3.0 and 0.3.1

No migration or new variable is required. Keep the domain and database binding unchanged. The previous public release is Sites version 6. Its compiled Worker SHA-256 is `1bb544e8e907824d115b2e9298b6e2d19c164587e6cffe9623da48c0adfa02b8`. Check both the saved version and its binding before any rollback. If the owner approves a rollback, promote the saved compatible Worker against the current database, then verify the landing page, both integrity digests, manifest and service worker. Close existing game tabs before reopening to switch the service worker. A downgrade drops the new request and UI protections and reverts the bare-king timeout rule. Newer tabs can lose uncached sounds until reloaded. Preserve live play and do not restore an old database as part of a code rollback.

`npm run test:ui` includes the Worker/standalone exercise, full UI journeys, accessibility and offline install/update checks. To save sanitized per-path evidence locally, run `node tools/check-journeys.mjs /tmp/journeys.json` and `node tools/check-accessibility.mjs . /tmp/axe.json` after the multiplayer build. Measurement uses `node tools/check-performance.mjs . /tmp/performance.json`. Run independently from competing browser jobs. Lab timing is not a field SLO.

### Additional engines

The optional `node tools/check-engines.mjs` runs a smaller bot, rapid-input, replay, puzzle and two-seat journey in Firefox and WebKit. Use the Playwright browsers matching the lockfile and their Linux dependencies. To obtain browser binaries, run `node node_modules/playwright-core/cli.js install firefox webkit` in the test environment. Keep the same `PLAYWRIGHT_BROWSERS_PATH` for installation and the run. The standard CI gate uses Chromium. Safari, iOS and platform UI require separate checks.
