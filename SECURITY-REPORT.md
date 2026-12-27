# Rankshift Chess 0.3.0 security review

> Historical report. After this audit, the owner chose to make the source public at [Jimmygodlight/chess-6x6](https://github.com/Jimmygodlight/chess-6x6). See [the current release guide](RELEASE.md) for deployment instructions.

This document records the previous release. See [the 0.3.1 audit](RELEASE-REPORT.md) for current evidence.

## Scope

This report covers the independent repository, installable web client, standalone HTML, Vercel function, Cloudflare Worker, local SQLite adapter and offline iOS project. The review used OWASP ASVS, the OWASP Top 10 and OWASP guidance on session management, origin checks, content security policy and secure logging as defensive references. This is a release engineering review with isolated tests, without penetration testing, formal certification or inspection of real matches.

## Controls and changes

| Area | Implementation and verification |
| --- | --- |
| Identity and isolation | Browser-generated 128-bit credentials, scoped digests, separate player and observer views, turn checks, validated revisions and seven-day inactivity expiry. API tests cover simultaneous joins, stale actions, clocks, rematches and unauthorized seats. No application login cookie is used. |
| Rules and premoves | The client queues one speculative reply in memory and resolves it against a fresh legal move list. Both backends check legality independently. Tests cover captures, promotions, en passant, Chess960, terminal states, castling and replay validation. |
| Inputs and output | Same-origin JSON POST requests, Fetch Metadata checks, no query parameters, bounded streams, closed option sets and validated reply fields. Server error details and extra response fields stay out of the UI. No HTTP upload endpoint. Local iOS replay inputs are bounded, parsed as data and checked by the engine. |
| Browser and privacy | Restricted self-hosted resources, frame ancestors limited to self, HTTPS policy, no-store API responses, SRI and offline script hashes. The service worker precaches a public allowlist. No remote analytics or third-party scripts. Browser tests check for unexpected requests and policy violations. |
| Storage and quotas | D1 uses prepared queries and revision checks. Private Blob reads skip the cache. Writes use create-only or matching ETags. Both paths enforce game expiry, admission and write budgets. Storage doubles cover races, expiry, rejection and private errors. |
| Secrets and dependencies | Explicit deployment exclusions, server-only managed Blob access, environment loading disabled in Vite, no client credentials embedded. Direct versions are exact. Registry, SHA-512 integrity and build asset policies are checked before release. |
| CI and recovery | Read-only checkout, pinned actions, disabled install scripts, weekly Dependabot updates, dependency audit, signature checks, scanner and browser regressions. Local SQLite recovery exercises restored seats, revisions and committed moves. |

## Observed locally

- All 148 automated tests and 6 built Worker checks passed. Chess960 coverage includes all 960 arrays and 3,840 castling cases. The engine matched standard opening move counts through depth four.
- Chromium passed bot play, offline startup, invite, resume, matching Chess960 positions, premoves, conditional jump recapture, cancellation and undo. No unexpected network requests or policy violations occurred during the isolated scenarios.
- A clean locked install, TypeScript checks and builds passed. The npm audit reported zero known vulnerabilities. Registry signatures verified for 47 installed packages and attestations for 16. This is a point-in-time result.
- Gitleaks 8.28.0 and the local detection fixtures passed on the prepared worktree and build outputs. The independent repository starts with a new history. Release packaging includes a second scan of all local refs after committing. No inaccessible remote objects or external logs are covered.
- The Vercel Node builder packaged the API for Node 24. The emitted handler loaded and rejected a synthetic GET with HTTP 405. Wrangler's deployment dry run found the single expected D1 binding. No production rooms were used.
- The bundled iOS game matched the standalone HTML. Project structure and simulated native bridge checks passed. Swift compilation, signing and device behavior could not be verified on Linux.

## Remaining risks in priority order

| Severity | Risk and owner action |
| --- | --- |
| High if misconfigured | Public storage or production credentials in an untrusted preview could expose room state. Before launch confirm private storage, separate environments, owner-only administration and secret scope in the provider dashboard. No live configuration was verified here. |
| Medium | Invite links grant the first open seat. A compromised browser profile or injected same-origin script could read seat credentials. Use a dedicated app origin, send invites privately and cancel unwanted invitations. There is no seat recovery service. |
| Medium | Polls and room updates consume provider quota. Per-client limits are scoped to one runtime instance. Review traffic, budgets and platform abuse controls. Blob TTL adds an advanced operation per room write. Distributed volume and latency have not been tested. |
| Medium | Restore testing used disposable SQLite state. Verify the real provider recovery point, private backup retention and a compatible previous deployment before any future production rollback. Preserve later moves. |
| Low | Cached clients may retain earlier game behavior until reopened. Older replays intentionally keep the old rules. New domains have separate local storage and live seats do not migrate. |

## Account and platform limits

GitHub denied creating the selected private repository through the available integration. Vercel denied project creation with the connected permissions. At preparation time, remote publication, repository protection, hosted CI, private storage, HTTPS delivery and provider rollback were unverified. The Cloudflare CLI had no authenticated owner session. No source was pushed to the existing public repository. The [release guide](RELEASE.md) covers owner-controlled deployment and recovery. The [iOS guide](ios/README.md) covers Xcode, signing, privacy disclosures and device validation.
