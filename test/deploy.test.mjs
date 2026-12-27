import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { devNull } from 'node:os'
import test from 'node:test'
import { deploy, migrationQuery, verifyMigrations } from '../tools/deploy-cloudflare.mjs'

const files = ['wrangler.jsonc', 'wrangler.owner.jsonc']
const scripts = JSON.parse(readFileSync('package.json')).scripts
const names = ['0000_matches.sql', '0001_room_limits.sql']
const metadata = (rows = names) =>
  JSON.stringify([{ success: true, results: rows.map(name => ({ name })) }])

// No test in this suite may call a remote command, even when a case fails.
function fixture(path, overrides = {}) {
  const target = JSON.parse(readFileSync('wrangler.jsonc'))
  target.d1_databases[0].database_id = randomUUID()
  const calls = []
  const options = {
    interactive: true,
    env: {},
    read: async (file, mode) => {
      assert.equal(file, path)
      assert.equal(mode, overrides.dryRun ? 'local' : 'deploy')
      return structuredClone(target)
    },
    run: args => {
      calls.push(args)
      if (args.includes('--json')) return metadata()
    },
    confirm: async () => true,
    ...overrides,
  }
  return { calls, target, options, start: () => deploy(path, options) }
}

test('both npm release commands require checks and use the guarded deployment path', () => {
  assert.equal(scripts.deploy, 'npm run release:check && node tools/deploy-cloudflare.mjs wrangler.jsonc')
  assert.equal(scripts['deploy:owner'], 'npm run release:check && node tools/deploy-cloudflare.mjs wrangler.owner.jsonc')
  assert.equal(scripts['check:cloudflare'], 'node tools/deploy-cloudflare.mjs wrangler.jsonc --dry-run')
})

for (const path of files) {
  test(path + ' pins the checked file through dry run, migrations, verification and upload', async () => {
    const { start, calls } = fixture(path)
    await start()
    const pinned = ['--config', path, '--env-file', devNull]
    assert.deepEqual(calls, [
      ['deploy', '--no-bundle', '--strict', '--dry-run', ...pinned],
      ['d1', 'migrations', 'apply', 'DB', '--remote', '--force', ...pinned],
      ['d1', 'execute', 'DB', '--remote', '--json', '--command', migrationQuery, ...pinned],
      ['deploy', '--no-bundle', '--strict', ...pinned],
    ])
  })

  test(path + ' dry runs and declined confirmations cannot touch remote D1 or upload', async () => {
    for (const [interactive, env] of [[true, {}], [true, { CI: 'true' }], [false, { CI: 'false' }]]) {
      const { start, calls } = fixture(path, { interactive, env, confirm: async () => false })
      await assert.rejects(start, /cancelled/)
      assert.equal(calls.length, 1)
      assert.ok(calls[0].includes('--dry-run'))
    }
    const dry = fixture(path, { dryRun: true, confirm: () => assert.fail() })
    await dry.start()
    assert.equal(dry.calls.length, 1)
    assert.ok(dry.calls[0].includes('--dry-run'))
  })

  test(path + ' rejects environment overrides and config changes during a release', async () => {
    for (const env of [{ CLOUDFLARE_ENV: 'other' }, { WRANGLER_CI_OVERRIDE_NAME: 'other' }]) {
      const { start, calls } = fixture(path, { env })
      await assert.rejects(start, /override/)
      assert.equal(calls.length, 0)
    }
    const f = fixture(path)
    f.options.confirm = () => {
      f.target.d1_databases[0].database_id = randomUUID()
      return true
    }
    await assert.rejects(f.start, /configuration changed/)
    assert.equal(f.calls.length, 1)
  })
}

test('CI must verify D1 even if migration apply exits successfully without changing the schema', async () => {
  for (const env of [{ WORKERS_CI: '1' }, { CI: 'true' }]) {
    const f = fixture(files[0], { interactive: false, env, confirm: () => assert.fail() })
    const run = f.options.run
    f.options.run = args => {
      run(args)
      if (args.includes('--json')) return metadata(names.slice(0, 1))
    }
    await assert.rejects(f.start, /Upload stopped/)
    assert.equal(f.calls.length, 3)
    assert.ok(f.calls[2].includes('--json'))
  }
})

test('no subsequent command runs if Wrangler fails', async () => {
  for (const step of [1, 2, 3, 4]) {
    const f = fixture(files[0])
    const run = f.options.run
    f.options.run = args => {
      const result = run(args)
      if (f.calls.length === step) throw Error('Simulated failure')
      return result
    }
    await assert.rejects(f.start, /Simulated failure/)
    assert.equal(f.calls.length, step)
  }
})

test('missing or ambiguous migration evidence fails closed without echoing raw output', () => {
  verifyMigrations(metadata())
  for (const bad of [
    'private', 'null', '[]', '{}', metadata([]), metadata([names[0], names[0]]),
    metadata([...names, 'unknown.sql']), metadata().replace('true', 'false'),
    JSON.stringify([...JSON.parse(metadata()), { success: false }]),
  ]) {
    assert.throws(() => verifyMigrations(bad), error =>
      error.message.includes('Upload stopped') && !error.message.includes('private'))
  }
})
