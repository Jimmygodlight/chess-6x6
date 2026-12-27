// Run after npm run multiplayer. Exercise the actual bundle in memory without a listener.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { extname } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import { localDatabase } from '../server/local.ts'
import { privacyContent } from '../src/privacy.ts'
import { decodeReplay } from '../src/replay.ts'
import worker from '../worker-dist/server/index.js'

const origin = 'https://game.example'
const request = (path, options) => new Request(new URL(path, origin), options)
const asset = (path, method = 'GET') => worker.fetch(request(path, { method }), {})
const mime = {
  '': 'text/html',
  '.html': 'text/html',
  '.css': 'text/css',
  '.js': 'application/javascript',
  '.webmanifest': 'application/manifest+json',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.wav': 'audio/wav',
  '.woff2': 'font/woff2',
  '.md': 'text/plain',
}

test('the bundled Worker serves the game and every offline asset with its MIME type', async () => {
  const sw = await asset('/sw.js')
  assert.equal(sw.status, 200)
  assert.match(sw.headers.get('content-type'), /javascript/)
  assert.equal(sw.headers.get('cache-control'), 'no-cache')
  const list = (await sw.text()).match(/new Set\((\[.*?\])\.(?:filter|map)\(/)
  assert.ok(list, 'Missing generated service worker asset list')
  const files = JSON.parse(list[1])
  assert.ok(files.includes('./') && files.includes('./manifest.webmanifest'))
  assert.ok(!files.includes('./privacy.html'))
  const content = new Map()
  for (const path of files) {
    assert.ok(!path.includes('/api/'), 'A room endpoint must never be cached')
    const response = await asset(path)
    assert.equal(response.status, 200, path)
    assert.equal(response.headers.get('content-type').split(';')[0], mime[extname(path)], path)
    assert.equal(response.headers.get('x-content-type-options'), 'nosniff')
    if (path.startsWith('./assets/')) assert.match(response.headers.get('cache-control'), /immutable/)
    const bytes = Buffer.from(await response.arrayBuffer())
    assert.ok(bytes.length, path)
    content.set(path, bytes)
  }
  const html = content.get('./').toString()
  assert.equal(await (await asset('/index.html')).text(), html)
  for (const [, path] of html.matchAll(/(?:href|src)="(\.\/[^"]+)"/g)) {
    if (path === './privacy.html') continue
    assert.ok(content.has(path), `Uncached entry asset ${path}`)
  }
  const client = content.get(html.match(/<script[^>]+src="([^"]+)"/)[1]).toString()
  assert.ok(client.includes('/api/room'), 'Expected the multiplayer client')
  assert.ok(client.includes('./sw.js'))
  const manifest = JSON.parse(content.get('./manifest.webmanifest'))
  assert.equal(manifest.start_url, './')
  assert.equal(manifest.display, 'standalone')
  assert.ok(manifest.icons.length)
  assert.equal(files.filter((path) => path.endsWith('.wav')).length, 5)
  for (const [path, bytes] of content)
    if (path.endsWith('.wav')) {
      const name = path.match(/\/(move|jump|capture|check|mate)-/)[1]
      assert.deepEqual(bytes, readFileSync('src/audio/' + name + '.wav'))
    }
  assert.ok(!client.includes('data:audio/wav'))
  for (const icon of manifest.icons) {
    const png = content.get(icon.src)
    assert.ok(png, icon.src)
    assert.equal(png.readUInt32BE(0), 0x89504e47)
    assert.equal(`${png.readUInt32BE(16)}x${png.readUInt32BE(20)}`, icon.sizes)
  }
})

test('the public privacy page serves the policy without running the game', async () => {
  const response = await asset('/privacy.html')
  assert.equal(response.status, 200)
  assert.equal(response.headers.get('content-type'), 'text/html; charset=utf-8')
  assert.equal(response.headers.get('cache-control'), 'no-cache')
  const page = await response.text()
  const policy = privacyContent(readFileSync('PRIVACY.md', 'utf8'))
  assert.match(page, /<h1>Privacy policy<\/h1>/)
  assert.ok(page.includes('<div class="policy">' + policy + '</div>'))
  assert.doesNotMatch(page, /<script\b|\bon[a-z]+=|\bstyle=|\bsrc=/i)
  const game = await (await asset('/')).text()
  assert.ok(game.includes('<a href="./privacy.html" rel="privacy-policy">Privacy policy</a>'))
  const stylesheet = game.match(/<link\b[^>]*\brel="stylesheet"[^>]*>/)[0]
  assert.ok(stylesheet.includes('integrity="sha384-') && page.includes(stylesheet))
  assert.ok(page.includes('<a href="./">'))
  for (const [, path] of page.matchAll(/href="([^"]+)"/g)) {
    assert.ok(path === './' || path.startsWith('./assets/'))
    assert.equal((await asset(path)).status, 200)
  }
})

test('the static allowlist excludes unknown routes, server files and deployment metadata', async () => {
  for (const path of [
    '/missing',
    '/admin',
    '/admin/',
    '/api/admin',
    '/api/login',
    '/api/signup',
    '/api/payments',
    '/api/upload',
    '/api/query',
    '/api/unknown',
    '/.env.local',
    '/.dev.vars',
    '/wrangler.owner.jsonc',
    '/matches.sqlite',
    '/server/index.js',
    '/drizzle/0000_matches.sql',
    '/_headers',
    '/PRIVACY.md',
    '/other.html',
  ]) {
    for (const method of ['GET', 'HEAD']) {
      const response = await asset(path, method)
      assert.equal(response.status, 404, path)
      assert.equal(response.headers.get('cache-control'), 'no-store')
    }
    assert.equal((await asset(path, 'POST')).status, 405, path)
  }
  const head = await asset('/', 'HEAD')
  assert.equal(head.status, 200)
  assert.equal(head.body, null)
  assert.equal((await asset('/', 'POST')).status, 405)
  assert.equal((await asset('/api/room')).status, 405)
})

test('two seats share a legal turn and the packaged Worker keeps other visitors out', async (t) => {
  const db = new DatabaseSync(':memory:')
  t.after(() => db.close())
  const migration = new URL('../worker-dist/drizzle/0000_matches.sql', import.meta.url)
  db.exec(readFileSync(migration, 'utf8'))
  assert.ok(db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='matches'").get())
  const env = { DB: localDatabase(db) }
  async function post(token, payload, status = 200) {
    const req = request('/api/room', {
      method: 'POST',
      headers: { origin, 'content-type': 'application/json' },
      body: JSON.stringify({ token, ...payload }),
    })
    const response = await worker.fetch(req, env)
    const body = await response.json()
    assert.equal(response.status, status, JSON.stringify(body))
    assert.equal(response.headers.get('cache-control'), 'no-store')
    assert.ok(!('players' in body))
    return body
  }
  const [white, black, stranger] = ['a', 'b', 'c'].map((c) => c.repeat(32))
  const options = { size: 8, variant: 'once', color: 'w', clock: 'none' }
  const room = await post(white, { type: 'create', options })
  assert.equal(room.side, 'w')
  const { id } = room
  const joined = await post(black, { type: 'join', id })
  assert.equal(joined.side, 'b')
  assert.equal(joined.phase, 'playing')
  await post(stranger, { type: 'join', id }, 409)
  const move = { from: 63, to: 46, jump: true }
  const turn = { id, type: 'act', rev: joined.rev, action: { type: 'move', move } }
  await post(stranger, turn, 403)
  await post(black, turn, 409)
  const moved = await post(white, turn)
  assert.deepEqual(decodeReplay(moved.hash)?.moves, [move])
  const opponent = await post(black, { id, type: 'read' })
  assert.equal(opponent.hash, moved.hash)
  assert.equal(opponent.turn, 'b')
  const visitor = await post(stranger, { id, type: 'read' })
  assert.equal(visitor.side, null)
  assert.equal(visitor.hash, '')
})

test('all responses apply browser policy, never set cookies, and expose no CORS grants', async () => {
  const { securityHeaders } = await import('../server/headers.ts')
  for (const reply of [
    await asset('/'),
    await asset('/privacy.html'),
    await asset('/sw.js'),
    await asset('/missing'),
    await asset('/api/room'),
    await worker.fetch(
      request('/api/room', { method: 'OPTIONS', headers: { Origin: 'https://other.invalid' } }),
      {},
    ),
    await worker.fetch(
      request('/api/room', {
        method: 'POST',
        headers: { Origin: origin, 'content-type': 'application/json' },
        body: '{}',
      }),
      {},
    ),
  ]) {
    for (const [key, value] of Object.entries(securityHeaders))
      assert.equal(reply.headers.get(key), value)
    for (const name of [
      'access-control-allow-origin',
      'access-control-allow-credentials',
      'set-cookie',
      'server',
      'x-powered-by',
    ])
      assert.equal(reply.headers.get(name), null)
    if (reply.status >= 400) assert.equal(reply.headers.get('cache-control'), 'no-store')
  }
})
test('HTTPS is required, room requests never redirect or accept URL parameters', async () => {
  const get = await worker.fetch(new Request('http://game.example/'), {})
  assert.equal(get.status, 308)
  assert.equal(get.headers.get('location'), origin + '/')
  for (const address of ['http://game.example/api/room', origin + '/api/room?sample=1']) {
    const r = await worker.fetch(new Request(address, { method: 'POST' }), {})
    assert.equal(r.status, 400)
    assert.equal(r.headers.get('location'), null)
    assert.equal(r.headers.get('cache-control'), 'no-store')
  }
})
test('SRI protects same-origin JavaScript and CSS, no debug or unreviewed files are published', async () => {
  const { integrity } = await import('./assets.mjs')
  const html = await (await asset('/')).text()
  const refs = Array.from(
    html.matchAll(
      /<(?:link|script)\b[^>]*integrity="(sha384-[a-zA-Z0-9+/=]+)"[^>]*?(?:src|href)="(\.\/assets\/[^"]+)"/g,
    ),
  )
  assert.equal(refs.length, 2)
  for (const [, sri, url] of refs) {
    const response = await asset(url)
    const bytes = Buffer.from(await response.arrayBuffer())
    assert.equal(integrity(bytes), sri)
    assert.doesNotMatch(bytes.toString(), /sourceMappingURL=|VITE_TEST_MARKER_SHOULD_NEVER_SHIP/)
  }
  assert.doesNotMatch(html, /\bstyle=|\son[a-z]+=|<script(?![^>]*\bsrc=)/i)
  for (const url of [
    '/.env',
    '/.git/config',
    '/wrangler.jsonc',
    '/src/main.ts',
    '/package-lock.json',
    '/dist/server/index.js',
    '/nodes.map',
    '/drizzle/0001_room_limits.sql',
  ]) {
    assert.equal((await asset(url)).status, 404)
  }
})
