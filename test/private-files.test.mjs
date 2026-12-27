import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { privateFile } from '../tools/private-files.mjs'

test('index gate flags local credentials and data with only named templates exempted', () => {
  for (const file of [
    '.env', 'nested/.env.local', 'app/.ENV.production', '.envrc', '.dev.vars',
    'nested/.aws/config', '.wrangler/metadata', '.vercel/project.json', 'keys/private.pem',
    'local.sqlite-wal', 'backup.db', 'backup.sql.gz', 'data/credentials.json',
    'app/wrangler.owner.jsonc', '.git-credentials', '.ssh/config', 'nested/id_ed25519',
  ]) assert.ok(privateFile(file))
  for (const file of ['.env.example', 'app/.dev.vars.template', '.npmrc', 'test.ts', 'wrangler.jsonc'])
    assert.equal(privateFile(file), false)
})

test('a local hook blocks forced additions before the first commit without naming private files', t => {
  const root = mkdtempSync(join(tmpdir(), 'rankshift-git-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  // No inherited index or hooks from the caller's repository.
  const run = (cmd, ...args) => spawnSync(cmd, args, {
    cwd: root,
    encoding: 'utf8',
    env: { PATH: process.env.PATH, HOME: root, GIT_CONFIG_NOSYSTEM: '1' },
  })
  const git = (...args) => run('git', ...args)
  assert.equal(git('init', '-q').status, 0)
  const install = () => run(process.execPath, resolve('tools/private-files.mjs'), '--install')
  assert.equal(install().status, 0)
  const hook = join(root, '.git/hooks/pre-commit')
  const original = readFileSync(hook)
  assert.notEqual(install().status, 0)
  assert.deepEqual(readFileSync(hook), original)
  writeFileSync(join(root, 'package.json'), '{"type":"module"}')
  writeFileSync(join(root, '.env.sensitive-fixture'), 'fixture')
  assert.equal(git('add', '-f', '.env.sensitive-fixture', 'package.json').status, 0)
  const commit = () => git('-c', 'user.name=Test', '-c', 'user.email=test@example.invalid',
    'commit', '-q', '-m', 'synthetic')
  const blocked = commit()
  assert.notEqual(blocked.status, 0)
  assert.match(blocked.stderr, /Git privacy check stopped/)
  assert.doesNotMatch(blocked.stderr, /sensitive-fixture/)
  assert.equal(git('rm', '-q', '--cached', '.env.sensitive-fixture').status, 0)
  assert.equal(commit().status, 0)
})
