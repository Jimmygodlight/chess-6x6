# Security policy

## Reporting a problem privately

Contact the application owner privately. On GitHub, use **Security → Report a vulnerability** if enabled. Include the affected release, browser and a short description using a disposable local game. Keep real room URLs, player tokens, cookies, database rows, request bodies and screenshots containing private information out of reports and public issues. There is no dedicated public reporting mailbox configured.

Review the current release branch first. No long-term support or response-time commitment is implied. Verify the currently deployed version before describing a fix as live.

## Release and hosting boundaries

The public GitHub repository contains the reviewed source and an ID-free Cloudflare template. Use the [Cloudflare setup guide](CLOUDFLARE.md) for a dedicated D1 database. Keep the local owner configuration, Wrangler session, private room records and recovery material out of Git. Check the selected account and database ownership in the dashboard. A syntactically valid identifier alone cannot confirm ownership.

The GitHub checks use read-only repository permissions and no production secrets. The Worker dry run and loopback D1 simulation use synthetic data. The iOS job uses a new simulator with no signing credentials. Authorize deployments separately and keep production bindings away from pull requests. Review changes to dependencies, migrations, deployment scripts and workflow permissions before merging.

Deployment scripts pin the reviewed file for dry run, D1 operations and upload. Configuration changes or conflicting target overrides stop the operation. Terminal deployments require an affirmative answer before migration. Non-interactive CI jobs must be trusted because their deployment command authorizes the migration. A metadata-only verification step blocks publication on missing tables, failed queries or unexpected migration history. These checks do not establish database ownership or validate historical rows. See [deployment safeguards](CLOUDFLARE.md#deployment-safeguards).

## Access and privacy model

The [player privacy policy](PRIVACY.md) is the source for the Settings dialog, both online entry points, the hosted privacy page and the offline and iOS bundles. Keep data practices and the published notice in sync. Room requests omit browser credentials and limit the referrer to the origin. A room key is still needed in the request body to verify the seat.

- There is no account or password database. The unlisted room link authorizes a visitor to request the open seat. The first other browser to join gets that seat. A link preview only reads public metadata. Cancel an unused invitation if you sent it to the wrong person.
- Each player holds an independent, random 128-bit seat credential. The browser sends it only in the same-origin JSON request body. A share link contains the room ID in the fragment. A separate replay link intentionally reveals moves. Neither grants the other player's identity. Game state and moves are returned only to seated players.
- The server stores a room-scoped SHA-256 digest of each random credential. It checks membership, revision, turn and legality server-side. Clocks use server time. Revision-checked updates prevent simultaneous claims or moves from overwriting each other.
- Seat persistence uses origin-local browser storage. Treat that browser profile as the account. Same-origin scripts and device users can read local storage. Clearing it can permanently lose a seat. If storage is blocked, keep the tab open. Expired or invalid seats are removed on confirmed rejection. Older credentials for unvisited rooms can remain locally. Automatic local expiry based on one player's last visit could remove an active seat after the opponent moves.
- There are no application cookies, ambient session login, API keys, file uploads, payment processors or remote browser scripts. Room calls omit browser credentials. The server checks Origin and Fetch Metadata, accepts a missing or null Origin only with same-origin Fetch Metadata, and provides no cross-origin permission. A hosting layer can have its own cookies or logs.
- Access ends after seven days without a state change. Polls alone do not refresh that time. On D1 each creation prunes at most 32 expired rooms and 64 replenished rate counters. Physical deletion is opportunistic and backups can retain older rows. Restrict backup access, define retention with the owner, and use a scheduled, approved platform job if a strict deletion deadline applies.
- The PWA caches the public game files using a closed list. Multiplayer responses are marked `no-store`. There is no application request-body or token logging. Keep provider request logging, tracing and error reporting free of bodies, credentials, room links and local storage. Prefer aggregate status, latency and capacity metrics.

## Allowed traffic and storage

The API accepts POST JSON at `/api/room` with no query. It checks the declared and streamed request sizes against 4,096 bytes. The client bounds JSON responses at 8,192 bytes and reconstructs a typed, validated view. Online games draw at 1,024 individual moves. Unexpected input, unsupported media and storage errors receive bounded errors.

| Budget | Burst | Refill or cap |
| --- | ---: | --- |
| Client requests in one server instance | 64 | 8 per second |
| Client creations in one isolate | 6 | 1 every 30 seconds |
| All room creations sharing one storage backend | 24 | 1 every 30 seconds |
| Authorized mutations per room colour | 8 | 2 per second |
| Isolate client entries | 4,096 | Five-minute idle aging plus a shared overflow budget |
| Stored rooms | 2,048 | Atomic admission, never evict a current game to admit a new one |

The edge address is used only from trusted platform metadata, including the Vercel function’s platform-provided address. IPv6 addresses are grouped by /64. A per-isolate salt scopes the in-memory identifiers. An untrusted or unavailable address uses a shared bucket. D1 stores only global or room/colour credits. Counters can consume credit on a lost concurrent write. Throttled calls return HTTP 429 and Retry-After. These defaults suit a small game. They are not a distributed per-user identity service. Review the limits against legitimate traffic and configure the provider's volumetric controls separately.

On Vercel, every poll reads the private store directly. New room creation probes up to eight of 2,048 slots, so admission may stop before every slot is full. Writes use create-only or ETag preconditions. Each room write requests a seven-day storage TTL as well as enforcing expiry in the application. The TTL adds an advanced operation. Provider deletion and backup timelines remain outside the app. Monitor usage and enforce provider budgets before opening the game to large audiences. Do not share a store between environments.

The native iOS build has no network gameplay. Imported replay files are parsed locally with size and character limits, then validated by the engine. Never treat a replay as a credential. No user files are uploaded.

## Safe builds and hosting

Use a dedicated HTTPS origin. Never host user-controlled content on that origin. The web CSP limits scripts and styles to same-origin files, permits the bundled bot to run in a blob Worker and allows frames only from the same origin. The offline edition uses hashes for its embedded script and stylesheet. Pages hosts must apply `_headers` or equivalent rules. The standalone HTML cannot set HTTP response headers.

Use one production D1 database and separate local or staging databases. Only the game Worker needs its own `DB` binding. Grant a deploy identity the smallest allowed project scope. Keep schema administration and backups separate where the hosting provider permits. D1 bindings are database-wide capabilities. Membership checks provide row isolation in the application.

Never store credentials in client variables, `VITE_*`, Git, build assets, source maps, screenshots, CI output or shell arguments. The Cloudflare version uses a D1 binding. The Vercel function uses a dedicated private Blob store with server-only provider credentials. Vite environment-file loading and implicit public-directory copying are disabled. If a future integration needs credentials, inject them server-side through managed secret storage with a scoped, revocable identity. Avoid copying any environment file into a release.

## Automated checks

See the [0.3.5 security review](SECURITY-0.3.5.md) for the abuse cases and remaining operational risks. Before committing, review and run `node tools/private-files.mjs --install` once per checkout with Node 24. It installs a standalone copy of the staged filename check in the default local Git hooks folder and refuses to replace existing hooks. In a shared hook setup, integrate `node tools/private-files.mjs` with your existing checks. A fresh checkout does not inherit installed hooks. The release policy checks the Git index when available. Run the content scan as well, since an innocent file name can still contain a secret.

The root workflow checks pushes to main, pull requests, manual runs and a weekly schedule. It uses read-only repository permission, full history, pinned actions and no retained checkout credential. It performs an npm audit that fails at moderate severity, verifies registry signatures, runs tests and checks the bundled artifacts. Review each lockfile and action update, inspect integrity changes and require the workflow before merge. Enable native secret scanning, push protection and private disclosure in GitHub settings where available.

Run the following at the project root from a full checkout on Linux x64. The installer retrieves the versioned official Gitleaks archive over HTTPS and verifies both archive and executable digests. The subsequent scans run locally with redacted output and include the available Git history, worker assets and archives.

```sh
scanner_dir=$(mktemp -d)
python3 tools/scan-secrets.py --install-gitleaks "$scanner_dir/gitleaks"
python3 test/scan-secrets.test.py --gitleaks "$scanner_dir/gitleaks"
python3 tools/scan-secrets.py --gitleaks "$scanner_dir/gitleaks" .
```

Repeat the final command after building. For an extracted distribution, use `--worktree-only` and scan history separately in a full clone. The scanner stops on an incomplete scan. It excludes Git internals, dependency caches, Python caches and symlinks. It cannot guarantee detection of every secret or access deleted remote refs.

## Incident response

1. Restrict affected access with the owner's authorization. Preserve only the minimum required redacted evidence.
2. Revoke and replace an exposed provider credential at its issuer. If a player seat is compromised, isolate the affected room and coordinate a fresh match. Possession of the room link alone cannot reset a taken seat.
3. Review relevant access and billing events. Notify the owner of the affected period, data, containment and follow-up. Obtain separate approval for history rewrites, forced revocation, data deletion or any production restore.
4. Add a synthetic regression case, rescan artifacts and use the [release guide](RELEASE.md) to restore service.

## 0.3.1 verification boundaries

The room endpoint bounds body reads at five seconds. The Vercel adapter supplies a shared eight-second SDK deadline. The client abandons stalled exchanges after ten seconds, respects service backoff for automatic reads and reconciles by reading the room. Never blindly replay writes after a timeout. Malformed storage metadata fails closed without a repair write. A stale tab pauses local autosaving when it detects another save. This is a best-effort check and does not make localStorage transactional.

The general CSP uses same-origin framing. Only the published Sites build adds the first-party ChatGPT frame, as documented in [hosting](hosting/README.md). Service worker cleanup is scope-specific. Public audio files are allowlisted. No runtime secrets are needed for the browser. Do not deploy QA outputs or environment files. In iOS, treat Files and replay titles as untrusted. Import is limited to regular local files of at most 4 KiB. Apple signing, file protection, privacy disclosures and production app permissions require a device review.

The workflow runs the built Worker, browser journeys, axe checks and offline recovery tests. It has no deployment job or production credentials. Review status and latency in aggregate at the provider. Alert on sustained 5xx responses, unexpected 429 growth, increased admission failures and database capacity. Keep request payloads, room URLs, headers, replay strings and per-player identifiers out of telemetry. Monitoring and provider backups are operational prerequisites for a wider launch.
