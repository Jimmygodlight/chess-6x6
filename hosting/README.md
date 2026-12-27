# Public web release

[Play Rankshift Chess](https://one-knight-only-play.elated-basil-3696.chatgpt.site/)

The interim web release uses Cloudflare through Sites, under the owner's existing public game address. It retains the previous D1 binding and schema. Rooms created before the update use their original rules. If an older tab cannot open a new invitation, close existing game tabs and reopen the link. To use the expanded rules, start a new game.

## Reproduce the hosted Worker

The 0.3.1 Worker is built from release `v0.3.1` with the adjacent host-specific patch. The patch keeps framing limited to the current site and the existing ChatGPT frame, expires only the two recognized old game asset caches, and minifies the Worker. It contains no provider identifiers, credentials or production data. For a move to an independent origin, use the default build in the [release guide](../RELEASE.md) and leave this patch unapplied.

To reproduce the hosted bundle from the repository root, use Node 24.22.3, npm 11.19.1 and a disposable checkout.

```sh
source_dir="$PWD"
staging_dir=$(mktemp -d)
git archive v0.3.1 | tar -x -C "$staging_dir"
cd "$staging_dir"
git apply "$source_dir/hosting/sites-v0.3.1.patch"
node tools/policy.mjs
npm ci --ignore-scripts --no-fund --no-audit
npm run release:check
sha256sum worker-dist/server/index.js
```

The release SHA-256 is `5872e6c69538d0d902ebc111fb832ed9949cc6f64c6daa88063f5ec4fa5bb8ad`. This command sequence performs no publication. The compiled Worker and unchanged migration metadata are sufficient for a deployment. Only the compiled Worker and migration metadata go to the runtime. Keep source, credentials, logs and databases outside the web asset directory.

## Moving the game

A new host starts with separate browser storage and server data. Existing invitations keep using the current origin. Keep the old host available while games finish. Export replays to move games between browsers. Never transfer seat credentials in links or post credentials in the repository.
