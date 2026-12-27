# Rankshift Chess 0.3.5 security review

The review covers the application source and packaged Worker, web, offline and iOS builds. The checks use synthetic games in local test harnesses and disposable storage. No production account, game, credential or database was tested. The published source and the live playtest site can run different versions.

## Checklist coverage

| Concern | Protection and evidence |
| --- | --- |
| 1. Admin URL | The application has no admin route or role. The packaged Worker serves a closed set of files and one room endpoint. The Worker tests check GET, HEAD and POST on admin, private file, upload, query and other unsupported routes. |
| 2. Changing a room ID | Room IDs and seat keys are separate, random values. The server checks a room-specific hash and rejects a key equal to its room ID. Tests substitute a different room ID across two occupied rooms and verify that no seat, moves or write access transfers. |
| 3. API keys in the browser | The client uses no provider API key. Vite environment loading is disabled. The build checks for unintended environment access and a synthetic marker. The decoded release scan covers bundled assets. The player's own random seat key remains accessible to that browser profile. |
| 4. Changing prices | No store or price inputs exist. For the analogous game controls, the server derives legal moves, remaining time and results. Unexpected state fields are rejected. |
| 5. Negative quantities | No orders exist. The API validates safe integer revisions, board sizes, squares and bounded time controls. Tests exercise noncanonical values, invalid ranges and unexpected types. |
| 6. Fake payments | No payment provider, webhook or purchase unlock exists. The server rejects fabricated game results, seat assignments and extra fields. |
| 7. Repeating an action | Accepted changes advance a revision. D1 uses conditional updates and private Blob storage uses ETags. Tests cover concurrent joins, repeated moves and repeated draw actions. Creating a new game can intentionally create another room and is rate limited. |
| 8. Admin at signup | No signup or client-defined privileges exist. The server chooses the host colour and controls which seat can perform each action. Unknown role fields fail validation. |
| 9. Guessing a login code | There is no password, short code or login form. Invitations and browser seat keys each use 128 random bits. The API limits requests, creation and game changes. Only synthetic access checks were used. |
| 10. Prompt injection | The computer opponent runs a local chess search. There is no language model, prompt, agent, tool access or external AI service in the game. |
| 11. Script in a username | No player username field exists. The app validates replay codes without navigating to pasted URLs, filters native replay titles, renders them as plain text, escapes policy text and applies CSP. Tests cover invalid text, rejected inputs and preserved saves. |
| 12. Disguised uploads | There is no server file upload. The native importer checks the opened local file, extension, regular file type, byte count, UTF-8 and single-code structure. The engine checks the moves. Browser and iOS pasting accept a code or HTTP(S) link. |
| 13. Environment files in Git | Ignore rules, an index check and an optional local pre-commit hook block common sensitive filenames. A disposable test repository exercises forced staging. The separate redacted scanner checks available history and build contents. |
| 14. Direct database queries | No client SQL interface or database credential exists. The server selects statements and binds parameters. A test checks unexpected query fields are rejected before storage access and statement text contains no supplied game values. Blob reads use private objects and compare the full room ID. |

## Further checks

The project tests cross-origin refusals, strict JSON and body limits, stalled requests, stale revisions, corrupted storage, expiry, capacity, rate limits, generic errors, HTTPS, response headers, offline cache isolation, restore and deployment checks. The browser sends only the origin as the referring URL on room requests. The privacy page is script-free and the same notice is available offline in Settings. See [verification commands](RELEASE.md), [security controls](SECURITY.md) and the [player notice](PRIVACY.md).

## Remaining risks and owner actions

| Priority | What remains |
| --- | --- |
| High if using this release for live games | Production protection depends on deploying this version and verifying the intended database, IAM roles, logs, backups and provider controls. No live configuration, retention or recovery guarantees follow from local tests. Keep unrelated projects on separate origins and databases. |
| High if other people can push code | GitHub reported the main branch as unprotected during review. Restrict write access, require the security workflow and review changes to the workflow itself. Native secret scanning and push protection status could not be confirmed. Verify them in repository settings. Local hooks can be bypassed and do not propagate to new checkouts. |
| Medium | Anyone with an unused invite can claim its open seat. This is intentional for link-based play. Share privately and cancel a misdirected invitation. Browser-profile access can expose saved seats. A leaked seat key has no independent remote revocation control. |
| Medium | Per-instance traffic controls have limits against distributed traffic. Monitor provider quotas, configure edge limits as needed and avoid logging bodies or private links. Expired records and backups can persist beyond the seven-day access window. |
| Before wider distribution | Supply a monitored private contact and operator details, verify the published privacy URL and review actual data practices and store disclosures. Test native Files providers, accessibility and signed builds on physical devices. |

This review cannot guarantee prevention of every incident. New accounts, payments, uploads, AI features or third-party code require a fresh review before deployment.
