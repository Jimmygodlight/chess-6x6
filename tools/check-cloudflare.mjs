import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { readFileSync, readdirSync } from 'node:fs'
import { readConfig } from './cloudflare-config.mjs'
import { Miniflare, convertV4MiniflareOptions } from 'miniflare'

const file = (name) => readFileSync(new URL('../' + name, import.meta.url), 'utf8')
const template = process.env.GITHUB_REPOSITORY?.toLowerCase() === 'jimmygodlight/chess-6x6'
const config = await readConfig('wrangler.jsonc', template ? 'public' : 'local')

const worker = new Miniflare(convertV4MiniflareOptions({
  cf: false,
  host: '127.0.0.1',
  workers: [{
    name: 'game',
    modules: true,
    script: file(config.main),
    compatibilityDate: config.compatibility_date,
    d1Databases: ['DB'],
    outboundService: () => new Response('Blocked', { status: 403 }),
  }],
}))

try {
  const db = await worker.getD1Database('DB')
  const migrations = readdirSync(new URL('../drizzle/', import.meta.url)).filter(f => f.endsWith('.sql')).sort()
  for (const migration of migrations) {
    for (const sql of file('drizzle/' + migration).split('--> statement-breakpoint')) {
      if (sql.trim()) await db.prepare(sql).run()
    }
  }
  const origin = 'https://isolated.invalid'
  const game = await worker.dispatchFetch(origin + '/')
  assert.equal(game.status, 200)
  assert.match(game.headers.get('content-security-policy'), /frame-ancestors 'self'/)
  assert.ok((await game.text()).includes('Rankshift'))
  const token = () => randomBytes(16).toString('hex')
  const a = token(), b = token()
  const request = async (payload, status = 200) => {
    const response = await worker.dispatchFetch(origin + '/api/room', {
      method: 'POST',
      headers: { origin, 'content-type': 'application/json' },
      body: JSON.stringify(payload),
    })
    assert.equal(response.status, status)
    assert.equal(response.headers.get('cache-control'), 'no-store')
    const text = await response.text()
    assert.ok(!text.includes(a) && !text.includes(b), 'Response exposed a seat token')
    return JSON.parse(text)
  }
  const { id } = await request({
    type: 'create', token: a, options: { clock: 'none', variant: 'once', size: 6, color: 'w' },
  })
  let state = await request({ type: 'join', id, token: b })
  for (const [player, from, to] of [[a, 27, 21], [b, 8, 20], [a, 21, 14]]) {
    state = await request({
      type: 'act', id, token: player, rev: state.rev,
      action: { type: 'move', move: { from, to, jump: false } },
    })
  }
  assert.equal(state.rev, 5)
  const final = await request({ type: 'read', id, token: b })
  assert.ok(final.hash && final.hash === state.hash, 'Reload did not match the saved position')
  const draw = await request({ type: 'act', id, token: a, rev: state.rev, action: { type: 'draw' } })
  const agreed = await request({ type: 'act', id, token: b, rev: draw.rev, action: { type: 'draw' } })
  assert.equal(agreed.result.reason, 'agreement')
  console.log('Local Worker and D1 passed. Checked page, two seats, en passant, refresh and agreed draw.')
} finally {
  await worker.dispose()
}
