// Run the real CLI in a disposable checkout with distracting config files.
// Only dry runs and local D1 operations are allowed through the adapter below.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { copyFileSync, cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { readConfig } from './cloudflare-config.mjs'
import { deploy } from './deploy-cloudflare.mjs'

const root = mkdtempSync(join(tmpdir(), 'rankshift-check-'))
const cli = fileURLToPath(new URL('bin/wrangler.js', import.meta.resolve('wrangler/package.json')))
const config = JSON.parse(readFileSync('wrangler.example.jsonc'))
config.workers_dev = true
config.d1_databases[0].database_id = randomUUID()
const persisted = join(root, 'local-d1')
const local = ['--local', '--persist-to', persisted]
let uploads = 0
let simulateSkippedMigration = false

function run(args) {
  if (args[0] === 'deploy') {
    if (!args.includes('--dry-run')) {
      // Never send an upload to Wrangler.
      uploads++
      return
    }
  } else {
    assert.equal(args[0], 'd1')
    assert.ok(['execute', 'migrations'].includes(args[1]))
    assert.ok(args.includes('--remote'))
    args = args.flatMap(arg => arg === '--remote' ? local : [arg])
    assert.ok(!args.includes('--remote'))
    if (simulateSkippedMigration && args[1] === 'migrations') return
  }
  const result = spawnSync(process.execPath, [cli, ...args], {
    cwd: root,
    encoding: 'utf8',
    env: { PATH: process.env.PATH, HOME: root, XDG_CONFIG_HOME: root, WRANGLER_SEND_METRICS: 'false' },
  })
  assert.equal(result.status, 0, 'Local Wrangler failed at ' + args.slice(0, 2).join(' '))
  return result.stdout
}

try {
  mkdirSync(join(root, 'worker-dist/server'), { recursive: true })
  copyFileSync('worker-dist/server/index.js', join(root, config.main))
  mkdirSync(join(root, '.wrangler/deploy'), { recursive: true })
  writeFileSync(join(root, '.wrangler/deploy/config.json'), JSON.stringify({ configPath: 'missing.json' }))
  writeFileSync(join(root, 'wrangler.json'), 'invalid alternate config')
  const options = {
    run, read: (file, mode) => readConfig(join(root, file), mode),
    env: {}, interactive: true, confirm: async () => true,
  }
  for (const path of ['wrangler.jsonc', 'wrangler.owner.jsonc']) {
    writeFileSync(join(root, path), JSON.stringify(config))
  }

  // Apply just the initial migration to simulate a previous release.
  mkdirSync(join(root, 'drizzle'))
  copyFileSync('drizzle/0000_matches.sql', join(root, 'drizzle/0000_matches.sql'))
  await assert.rejects(deploy('wrangler.jsonc', options), /history do not match/)
  cpSync('drizzle', join(root, 'drizzle'), { recursive: true })
  simulateSkippedMigration = true
  await assert.rejects(deploy('wrangler.owner.jsonc', options), /history do not match/)
  assert.equal(uploads, 0)
  simulateSkippedMigration = false
  await deploy('wrangler.owner.jsonc', options)
  await deploy('wrangler.jsonc', options)
  assert.equal(uploads, 2)
  console.log('Local D1 passed. Alternate configs ignored, incomplete and skipped migrations blocked, upgrade and retry verified.')
} finally {
  rmSync(root, { recursive: true, force: true })
}
