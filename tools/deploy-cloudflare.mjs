import { spawnSync } from 'node:child_process'
import { readdirSync } from 'node:fs'
import { devNull } from 'node:os'
import { createInterface } from 'node:readline/promises'
import { fileURLToPath } from 'node:url'
import { isDeepStrictEqual } from 'node:util'
import { readConfig } from './cloudflare-config.mjs'

const cli = fileURLToPath(new URL('bin/wrangler.js', import.meta.resolve('wrangler/package.json')))
const migrations = readdirSync(new URL('../drizzle/', import.meta.url)).filter(f => f.endsWith('.sql')).sort()
// Check migration metadata and the two required tables without reading any game rows.
export const migrationQuery = `SELECT name FROM d1_migrations
  WHERE (SELECT count(*) FROM sqlite_master
    WHERE type = 'table' AND name IN ('matches', 'room_limits')) = 2
  ORDER BY name`

export function verifyMigrations(output) {
  let response
  try {
    response = JSON.parse(output)
  } catch {
    throw Error('D1 did not return valid migration metadata. Upload stopped.')
  }
  const result = response?.[0]
  if (!Array.isArray(response) || response.length !== 1 || result?.success !== true ||
      !Array.isArray(result.results) || !migrations.length ||
      !isDeepStrictEqual(result.results.map(row => row?.name), migrations)) {
    throw Error('D1 tables or migration history do not match this release. Upload stopped.')
  }
}

function wrangler(args) {
  const capture = args.includes('--json')
  const child = spawnSync(process.execPath, [cli, ...args], {
    stdio: capture ? ['ignore', 'pipe', 'inherit'] : 'inherit',
    encoding: 'utf8',
  })
  if (child.error || child.status !== 0) throw Error('Wrangler did not complete. Deployment stopped.')
  return child.stdout
}

async function confirmDeployment(config) {
  if (!process.stdin.isTTY) return false
  const prompt = createInterface({ input: process.stdin, output: process.stdout })
  try {
    console.log('Reviewed migrations:', migrations.join(', '))
    const answer = await prompt.question(
      'Apply pending migrations to ' + config.d1_databases[0].database_name +
      ' and publish ' + config.name + '? [y/N] ',
    )
    return /^(y|yes)$/i.test(answer.trim())
  } finally {
    prompt.close()
  }
}

export async function deploy(path, {
  dryRun = false, run = wrangler, read = readConfig, confirm = confirmDeployment,
  env = process.env, interactive = Boolean(process.stdin.isTTY),
} = {}) {
  if (!['wrangler.jsonc', 'wrangler.owner.jsonc'].includes(path)) throw Error('Invalid Worker config path')
  const mode = dryRun ? 'local' : 'deploy'
  const config = await read(path, mode)
  if (env.CLOUDFLARE_ENV ||
      (env.WRANGLER_CI_OVERRIDE_NAME !== undefined && env.WRANGLER_CI_OVERRIDE_NAME !== config.name)) {
    throw Error('Cloudflare environment or Worker override conflicts with the validated configuration.')
  }
  // Pin the same file throughout. Do not discover alternate configs, build redirects or local .env files.
  async function invoke(...args) {
    if (!isDeepStrictEqual(config, await read(path, mode))) throw Error('Deployment configuration changed.')
    return run([...args, '--config', path, '--env-file', devNull])
  }
  const upload = ['deploy', '--no-bundle', '--strict']
  await invoke(...upload, '--dry-run')
  if (dryRun) return

  // Wrangler can return success on a declined migration. Own the single confirmation
  // before touching D1, and independently verify the result before uploading.
  const automated = ['true', '1'].includes(env.CI) || ['true', '1'].includes(env.WORKERS_CI)
  if ((interactive || !automated) && !await confirm(config)) {
    throw Error('Deployment cancelled before remote changes.')
  }
  await invoke('d1', 'migrations', 'apply', 'DB', '--remote', '--force')
  verifyMigrations(await invoke('d1', 'execute', 'DB', '--remote', '--json', '--command', migrationQuery))
  await invoke(...upload)
}

if (import.meta.main) {
  const [path, ...options] = process.argv.slice(2)
  if (options.length && !isDeepStrictEqual(options, ['--dry-run'])) throw Error('Invalid deployment arguments')
  await deploy(path, { dryRun: options.length === 1 })
}
