import assert from 'node:assert/strict'
import { readFileSync, mkdtempSync, writeFileSync, symlinkSync, cpSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import test from 'node:test'
import { checkAssets, checkPublicOutput, integrity, protectEntry } from '../tools/assets.mjs'
import { checkClientSource, checkSources, checkLock, checkCloud } from '../tools/policy.mjs'
import { securityHeaders } from '../server/headers.ts'

test('approved build inputs and policies pass', () => checkSources())
test('locked dependencies require exact versions, npm registry URLs and integrity', () => {
  const pkg = JSON.parse(readFileSync('package.json'))
  const lock = JSON.parse(readFileSync('package-lock.json'))
  for (const change of [
    { resolved: 'https://mirror.invalid/a.tgz' },
    { integrity: '' },
    { link: true },
  ]) {
    const edited = structuredClone(lock)
    Object.assign(edited.packages['node_modules/vite'], change)
    assert.throws(() => checkLock(pkg, edited))
  }
  pkg.devDependencies.vite = '*'
  assert.throws(() => checkLock(pkg, lock))
})
test('deployment template rejects additional bindings or an actual production ID', () => {
  const cfg = JSON.parse(readFileSync('wrangler.example.jsonc'))
  assert.throws(() => checkCloud({ ...cfg, vars: {} }))
  assert.throws(() => checkCloud({ ...cfg, preview_urls: true }))
  cfg.d1_databases[0].database_id = 'test-value'
  assert.throws(() => checkCloud(cfg))
})
test('CSP limits origins and disallows eval and inline script or style', () => {
  const csp = securityHeaders['Content-Security-Policy']
  for (const directive of [
    "default-src 'none'",
    "script-src 'self'",
    "connect-src 'self'",
    "base-uri 'none'",
    "style-src 'self'",
    "object-src 'none'",
    "form-action 'none'",
    "frame-ancestors 'self'",
  ]) {
    assert.ok(csp.split('; ').includes(directive))
  }
  assert.doesNotMatch(csp, /unsafe-|\*/)
  assert.equal(securityHeaders['Strict-Transport-Security'], 'max-age=31536000')
})
test('only reviewed public assets can be packaged, including files under subdirectories', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'knight-release-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  cpSync('pages', root, { recursive: true })
  assert.equal(checkAssets(root, true).length, 6)
  writeFileSync(join(root, 'privacy.html'), 'synthetic')
  assert.ok(checkAssets(root).includes('privacy.html'))
  assert.throws(() => checkAssets(root, true))
  for (const name of [
    '.env',
    'ignored.js',
    'icons/source.js.map',
    'icons/sample.txt',
    'secret.md',
    'PRIVACY.md',
    'other.html',
    'icons/privacy.html',
  ]) {
    const path = join(root, name)
    writeFileSync(path, 'synthetic')
    assert.throws(() => checkAssets(root))
    rmSync(path)
  }
  symlinkSync(join(root, 'manifest.webmanifest'), join(root, 'example'))
  assert.throws(() => checkAssets(root))
})
test('subresource digests change with content and missing entrypoints abort the build', () => {
  assert.notEqual(integrity('original'), integrity('changed'))
  assert.throws(() => protectEntry('<head></head>', '.'))
})

test('client code and packaged assets reject accidental env exposure or new trackers', () => {
  checkClientSource("const web = import.meta.env.MODE === 'multiplayer'")
  for (const src of [
    'import.meta.env.VITE_RELEASE_CHECK',
    'const all = import.meta.env',
    'import.meta["env"]',
    'process.env',
    'navigator.sendBeacon(url, data)',
    'document.cookie = value',
    'window.cookieStore.get(name)',
  ]) assert.throws(() => checkClientSource(src))
  checkPublicOutput('public code')
  for (const content of ['VITE_TEST_MARKER_SHOULD_NEVER_SHIP', 'sourceMappingURL=private.map']) {
    assert.throws(() => checkPublicOutput(content))
    assert.throws(() => checkPublicOutput(Buffer.from(content)))
    assert.throws(() => protectEntry(content, '.'), /environment marker/)
  }
})
