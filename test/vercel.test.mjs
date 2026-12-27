import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { securityHeaders } from '../server/headers.ts'
test('Vercel serves the same CSP and limits public files to the web build', () => {
  const config = JSON.parse(readFileSync('vercel.json', 'utf8'))
  assert.equal(config.framework, null)
  assert.equal(config.outputDirectory, 'pages-dist')
  assert.equal(config.buildCommand, 'npm run multiplayer')
  assert.equal(config.installCommand, 'npm ci --ignore-scripts --no-audit --no-fund')
  assert.deepEqual(config.functions, { 'api/room.ts': { maxDuration: 10 } })
  assert.equal(config.env, undefined)
  const headers = (source) =>
    Object.fromEntries(
      config.headers.find((h) => h.source === source).headers.map(({ key, value }) => [key, value]),
    )
  assert.deepEqual(headers('/(.*)'), securityHeaders)
  assert.equal(headers('/api/(.*)')['Cache-Control'], 'private, no-store')
  const ignored = readFileSync('.vercelignore', 'utf8').split('\n')
  for (const name of ['.env*', 'ios', '.dev.vars*', 'wrangler.jsonc', '*.sqlite*', '.vercel'])
    assert.ok(ignored.includes(name))
})
