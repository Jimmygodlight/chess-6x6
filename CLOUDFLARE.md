# Put Rankshift Chess in your Cloudflare account

[Deploy to Cloudflare](https://deploy.workers.cloudflare.com/?url=https://github.com/Jimmygodlight/chess-6x6)

This creates a public game on your own `workers.dev` address. A single Worker serves the game and its multiplayer API. The private D1 database holds rooms. Players need only the link and a browser. The app has no ChatGPT runtime, API key or paid service requirement. An account on the Workers Free plan is enough for a small pilot within [Workers](https://developers.cloudflare.com/workers/platform/limits/) and [D1](https://developers.cloudflare.com/d1/platform/limits/) quotas.

## First deployment from GitHub

1. Open the link above. Sign in to your own Cloudflare account and select the account that should control billing, data and the public URL. Stay on the free plan. If prompted, register a free Workers subdomain.
2. Connect your own GitHub account. The [Cloudflare deploy button](https://developers.cloudflare.com/workers/platform/deploy-buttons/) copies the project into a **new repository**. Use an unused name such as `rankshift-live`. Choose private visibility if available and limit the GitHub app to the repository it needs. The original [chess-6x6](https://github.com/Jimmygodlight/chess-6x6) remains public. If you want to deploy directly from that checkout, use the CLI path below.
3. Use an unused Worker name such as `rankshift-chess` and **create a new D1 database** such as `rankshift-matches` for the binding `DB`. Use lowercase names with hyphens. Do not select a database that holds another project's data. Cloudflare provisions the database and supplies its ID in the new copy.
4. Confirm the root directory is the repository root. Keep Node 24, dev dependencies, build command `npm run build` and deploy command `npm run deploy`. No app environment variables or secrets are required. Disable non-production branch builds and keep preview deployments disconnected from the live database. Do not paste tokens into GitHub.
5. Select **Deploy**. The deploy command checks the release and binding, runs a dry run and applies pending migrations. It verifies both required tables and the D1 migration history before uploading the Worker. If the database ID is missing it stops before any remote writes. Confirm Cloudflare has finished creating and binding the dedicated database before retrying. A plain Worker upload skips the migration step.
6. Open the resulting HTTPS address and follow the checks below. Save that address as the link to share. On iPhone, open it in Safari and use **Share → Add to Home Screen**.

Future automatic builds follow the new repository's connected production branch. Changes pushed only to the original repository do not automatically reach the copy. Review updates before merging them into the deployment branch. Keep credentials and database exports out of both repositories. Check Workers Builds settings and restrict pushes or disable automatic production deployments if you prefer manual releases.

## Deploy the existing checkout directly

Use this path **instead of** the button to keep one source repository. Run the [release checks](RELEASE.md) first. Use Node 24 with npm 11. In the Cloudflare dashboard, confirm the account and availability of both names and register a Workers subdomain. Run the commands individually. The sign-in opens a browser. Check the account shown by the CLI before creating the new database. Decline any prompt to edit the shared configuration.

```sh
git clone https://github.com/Jimmygodlight/chess-6x6.git
cd chess-6x6
node tools/policy.mjs
npm ci --ignore-scripts --no-audit --no-fund
npm exec --offline -- wrangler login --scopes account:read user:read workers_scripts:write d1:write
npm exec --offline -- wrangler whoami
npm exec --offline -- wrangler d1 create rankshift-matches
cp -n wrangler.jsonc wrangler.owner.jsonc
```

In the ignored `wrangler.owner.jsonc`, add a `database_id` property next to `database_name` using the UUID of the newly created database. Keep `binding` as `DB`. Confirm the file is ignored with `git check-ignore wrangler.owner.jsonc`. If names were already taken, choose unused names and update only the owner copy. Check the selected account before committing any remote changes. Run `npm run deploy:owner` after verifying the target. Check the Worker and database shown in the terminal. Answer **yes** to authorize both migration and publication. Any other answer cancels before remote changes. Log out with `npm exec --offline -- wrangler logout` on a shared machine.

## Deployment safeguards

Each step uses the same explicit `--config` file. A conflicting Worker name override, environment selection or configuration edit stops the release. Unrelated Wrangler configuration files, build redirects and local dotenv files are ignored. For CI, provide authentication through the provider environment. A trusted non-interactive job with `WORKERS_CI=1` or `CI=true` runs without a terminal prompt. Protect the deployment branch and keep those permissions away from untrusted builds.

A successful migration command alone does not authorize upload. The release checks the expected SQL filenames against `d1_migrations` and checks the presence of `matches` and `room_limits` using database metadata. No player records are queried. If this check fails, inspect the selected account, database and migration history. Preserve existing data and the previous Worker. A prior migration may already have succeeded. Resume with the same reviewed configuration after resolving the cause. Use provider rollback for an older Worker against a newer schema.

## Verify and recover

- Confirm the live game loads from the new HTTPS origin in a signed-out browser. Check that a Worker with one D1 binding named `DB` appears in your own dashboard. Verify the page, manifest, offline worker and integrity digests against the build. Use only disposable rooms during authorized acceptance testing.
- Verify a new invite in a second browser profile. Both players should see the same setup, synchronize a move and keep their own seats after refresh. Check a local game with the network offline after the app signals readiness.
- The new domain starts with fresh rooms and browser storage. Finish existing games at their original address. Export replays before switching to preserve moves. A replay does not move a live seat, clock or saved game. Keep the original host running until the transition is complete.
- Watch aggregate errors, CPU, requests and D1 reads/writes on Cloudflare. Set usage alerts if available. Check free quotas before expanding. This repository disables Worker request logging and preview URLs. Never enable request-body logging for live matches.
- Before later migrations, record the compatible Worker version and D1 recovery bookmark. Use a separate database to test restoration. For a code-only failure, roll back to a compatible Worker version with the current database. For a failed first deployment, continue using the original game. See [recovery procedures](RELEASE.md#recovery-and-rollback). Do not delete or overwrite live rooms to roll back code.

Static Cloudflare Pages can host the local-only edition. Use the Worker deployment above for game links and multiplayer.
