import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import test, { beforeEach, type TestContext } from 'node:test'
import { handleRoom as route, type Database } from '../server/api.ts'
import { ClientLimits, limits } from '../server/limits.ts'
import { localDatabase } from '../server/local.ts'
import type { GameOptions, LiveView } from '../src/protocol.ts'
import { initial } from '../src/engine.ts'
import { decodeReplay } from '../src/replay.ts'

const origin = 'https://example.org'
const url = origin + '/api/room'
const host = '1'.repeat(32)
const guest = '2'.repeat(32)
const third = '3'.repeat(32)
const options: GameOptions = { size: 8, variant: 'once', color: 'w', clock: 'none' }
const create = { type: 'create', token: host, options }
const move = { type: 'move', move: { from: 63, to: 46, jump: true } } // Rh1~g3

// Separate isolates keep mocked clocks and request counts independent.
let clientLimits: ClientLimits
beforeEach(() => {
  clientLimits = new ClientLimits()
})
const handleRoom = (req: Request, db: Database) => route(req, db, clientLimits)

function setup(t: TestContext) {
  const sql = new DatabaseSync(':memory:')
  t.after(() => sql.close())
  return { sql, db: localDatabase(sql) }
}

function request(body: unknown, headers: Record<string, string> = { origin }) {
  return new Request(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json; charset=utf-8', ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  })
}

async function send(db: Database, body: unknown): Promise<LiveView> {
  const response = await handleRoom(request(body), db)
  assert.equal(response.headers.get('cache-control'), 'no-store')
  const value = await response.json()
  assert.equal(response.status, 200, JSON.stringify(value))
  return value
}

test('the endpoint accepts only bounded, same-origin JSON requests', async (t) => {
  const { db, sql } = setup(t)
  for (const [req, expected] of [
    [new Request(url), 405],
    [request(create, {}), 403],
    [request(create, { origin: 'https://foreign.example', 'sec-fetch-site': 'same-origin' }), 403],
    [request(create, { origin, 'sec-fetch-site': 'cross-site' }), 403],
    [request(create, { origin, 'content-type': 'text/plain' }), 415],
    [request(create, { origin, 'content-type': 'application/json; charset=utf-16' }), 415],
    [request(create, { origin, 'content-encoding': 'gzip' }), 415],
    [request(create, { origin, 'content-length': '9999' }), 413],
    [request(create, { origin, 'content-length': '1' }), 400],
    [request(create, { origin, 'sec-fetch-site': '' }), 403],
    [request(create, { origin: 'null' }), 403],
    [new Request(url + '?extra=1', request(create)), 400],
    [request(' '.repeat(4097)), 413],
    [request('{'), 400],
    [request(null), 400],
    [request({ ...create, token: 'short' }), 400],
    [request({ ...create, token: 'A'.repeat(32) }), 400],
    [request({ ...create, id: third }), 400],
    [request({ ...create, options: { ...options, time: 100 } }), 400],
    [request({ ...create, options: { ...options, clock: 'constructor' } }), 400],
    [request({ type: 'act', token: host, id: third, rev: 0, action: move }), 400],
    [request({ type: 'act', token: host, id: third, rev: 1, action: { type: 'other' } }), 400],
    [request({ type: 'join', token: host, id: third, rev: 1 }), 400],
    [request({ type: 'read', token: host, id: 'A'.repeat(32) }), 400],
    [request({ type: 'read', token: host, id: third }), 404],
  ] as const) {
    const response = await handleRoom(req, db)
    assert.equal(response.status, expected)
    assert.equal(response.headers.get('cache-control'), 'no-store')
    assert.equal(typeof (await response.json()).error, 'string')
  }
  assert.equal(sql.prepare('SELECT count(*) AS n FROM matches').get()?.n, 0)
  const privateBrowser = request(create, { origin: 'null', 'sec-fetch-site': 'same-origin' })
  assert.equal((await handleRoom(privateBrowser, db)).status, 200)
})

test('seats are private, room-scoped and enforced on the authoritative move history', async (t) => {
  const { sql, db } = setup(t)
  const room = await send(db, create)
  const { id } = room
  assert.match(id, /^[a-f0-9]{32}$/)
  assert.equal(room.side, 'w')
  assert.equal(room.phase, 'waiting')
  assert.equal(room.setup, 'standard')
  assert.equal(decodeReplay(room.hash)?.setup, 'standard')
  assert.deepEqual(decodeReplay(room.hash)?.moves, [])
  const second = await send(db, create)
  assert.notEqual(id, second.id)
  const state = (roomId: string) =>
    JSON.parse(String(sql.prepare('SELECT state FROM matches WHERE id = ?').get(roomId)?.state))
  assert.notEqual(state(id).players.w, state(second.id).players.w)
  const joined = await send(db, { type: 'join', token: guest, id })
  assert.equal(joined.side, 'b')
  assert.equal(joined.phase, 'playing')
  for (const token of [host, guest]) assert.ok(!JSON.stringify(state(id)).includes(token))
  for (const digest of Object.values<string>(state(id).players)) {
    assert.match(digest, /^[0-9a-f]{64}$/)
    assert.ok(!JSON.stringify(joined).includes(digest))
  }
  const play = { type: 'act', token: host, id, rev: joined.rev, action: move }
  assert.equal((await handleRoom(request({ ...play, token: third }), db)).status, 403)
  assert.equal((await handleRoom(request({ ...play, token: guest }), db)).status, 409)
  const illegal = { ...play, action: { type: 'move', move: { from: 63, to: 0, jump: false } } }
  assert.equal((await handleRoom(request(illegal), db)).status, 400)
  const invalid = { ...play, hash: 'ignored', remaining: { w: 999999 } }
  assert.equal((await handleRoom(request(invalid), db)).status, 400)
  const moved = await send(db, play)
  assert.deepEqual(decodeReplay(moved.hash)?.moves, [move.move])
  assert.equal((await handleRoom(request(play), db)).status, 409)
  const opponent = await send(db, { type: 'read', token: guest, id })
  assert.equal(opponent.hash, moved.hash)
  assert.equal(opponent.turn, 'b')
  const stranger = await send(db, { type: 'read', token: third, id })
  assert.equal(stranger.hash, '')
  assert.equal(stranger.side, null)
})

// Hold both SELECT results until each contender has the same old snapshot.
function concurrentReads(db: Database): Database {
  let release: () => void
  let count = 0
  const ready = new Promise<void>((resolve) => {
    release = resolve
  })
  return {
    prepare(sql) {
      return {
        bind(...args) {
          const statement = db.prepare(sql).bind(...args)
          return {
            run: () => statement.run(),
            async first<T>() {
              const row = await statement.first<T>()
              if (++count === 2) release()
              await ready
              return row
            },
          }
        },
      }
    },
  }
}

test('compare-and-swap permits only one simultaneous claim or turn', async (t) => {
  const { db } = setup(t)
  const { id } = await send(db, create)
  const claims = concurrentReads(db)
  const seats = await Promise.all(
    [guest, third].map((token) => handleRoom(request({ type: 'join', id, token }), claims)),
  )
  assert.deepEqual(seats.map((r) => r.status).sort(), [200, 409])
  const { rev } = await send(db, { type: 'read', id, token: host })
  const turns = concurrentReads(db)
  const results = await Promise.all(
    [move, { type: 'resign' }].map((action) =>
      handleRoom(request({ type: 'act', id, token: host, rev, action }), turns),
    ),
  )
  assert.deepEqual(results.map((r) => r.status).sort(), [200, 409])
  const winner = await results.find((r) => r.ok)!.json()
  const live = await send(db, { type: 'read', id, token: host })
  assert.equal(live.rev, rev + 1)
  assert.equal(live.hash, winner.hash)
  assert.deepEqual(live.result, winner.result)
})

test('an expired clock is persisted before a late move can affect the board', async (t) => {
  const { db } = setup(t)
  let now = 1000
  t.mock.method(Date, 'now', () => now)
  const { id } = await send(db, { ...create, options: { ...options, clock: '3+2' } })
  const { rev } = await send(db, { type: 'join', id, token: guest })
  now += 180_001
  const late = request({ type: 'act', id, rev, token: host, action: move })
  assert.equal((await handleRoom(late, db)).status, 409)
  const result = await send(db, { type: 'read', id, token: guest })
  assert.deepEqual(result.result, { winner: 'b', reason: 'timeout' })
  assert.equal(result.rev, rev + 1)
  assert.deepEqual(decodeReplay(result.hash)?.moves, [])
})

test('only creation can select the clock, and a zero increment never refunds time', async (t) => {
  const { db } = setup(t)
  let now = 1_000
  t.mock.method(Date, 'now', () => now)
  const { id } = await send(db, { ...create, options: { ...options, clock: '1+0' } })
  const join = { type: 'join', id, token: guest }
  now += 90_000
  assert.equal((await handleRoom(request({ ...join, clock: 'none' }), db)).status, 400)
  const joined = await send(db, join)
  assert.equal(joined.clock, '1+0')
  assert.deepEqual(joined.remaining, { w: 60_000, b: 60_000 })
  now += 2_000
  const turn = { type: 'act', id, token: host, rev: joined.rev }
  const changed = { ...turn, action: { ...move, clock: '60+30' } }
  assert.equal((await handleRoom(request(changed), db)).status, 400)
  const moved = await send(db, { ...turn, action: move })
  assert.deepEqual(moved.remaining, { w: 58_000, b: 60_000 })
  now += 60_000
  const ended = await send(db, { type: 'read', id, token: guest })
  assert.deepEqual(ended.result, { winner: 'w', reason: 'timeout' })
  assert.deepEqual(ended.remaining, { w: 58_000, b: 0 })
})

test('inactivity expires rooms after seven days even with polling, then creation prunes them', async (t) => {
  const { db, sql } = setup(t)
  let now = 1000
  t.mock.method(Date, 'now', () => now)
  const { id } = await send(db, create)
  const week = 7 * 24 * 60 * 60 * 1000
  now += week - 1
  await send(db, { type: 'join', id, token: guest })
  now += week - 1
  const poll = { type: 'read', id, token: host }
  assert.equal((await send(db, poll)).phase, 'playing')
  now++
  assert.equal((await handleRoom(request(poll), db)).status, 404)
  await send(db, create)
  assert.equal(sql.prepare('SELECT id FROM matches WHERE id = ?').get(id), undefined)
})

test('storage errors never expose internal details', async (t) => {
  const { db, sql } = setup(t)
  sql.exec('DROP TABLE matches')
  const response = await handleRoom(request(create), db)
  assert.equal(response.status, 503)
  assert.doesNotMatch(await response.text(), /sqlite|table|matches/i)
})

test('inconsistent stored seats, clocks and board metadata cannot be acknowledged or overwritten', async (t) => {
  const { db, sql } = setup(t)
  const { id } = await send(db, create)
  const state = JSON.parse(String(sql.prepare('SELECT state FROM matches').get()?.state))
  for (const broken of [
    { ...state, players: { w: null, b: null } },
    { ...state, players: { w: state.players.w, b: state.players.w } },
    { ...state, clock: '7+31' },
    { ...state, remaining: { ...state.remaining, extra: guest } },
    { ...state, setup: 'old' },
    { ...state, position: { ...state.position, turn: 'b' } },
    { ...state, position: { ...state.position, history: [] } },
    { ...state, position: { ...state.position, board: [] } },
  ]) {
    const raw = JSON.stringify(broken)
    sql.prepare('UPDATE matches SET state = ? WHERE id = ?').run(raw, id)
    for (const type of ['read', 'join']) {
      const response = await handleRoom(request({ type, id, token: guest }), db)
      assert.equal(response.status, 503)
      assert.deepEqual(await response.json(), { error: 'Room service unavailable. Please try again.' })
    }
    assert.equal(sql.prepare('SELECT state FROM matches').get()?.state, raw)
  }
})

test('pre-setup D1 games retain both seats and old legal moves without rewriting rows on read', async (t) => {
  const { db, sql } = setup(t)
  const { id } = await send(db, create)
  const { rev } = await send(db, { type: 'join', token: guest, id })
  const row = JSON.parse(String(sql.prepare('SELECT state FROM matches').get()?.state))
  row.position = initial('once', false, 8, 'old')
  delete row.setup
  delete row.position.setup
  delete row.position.castling
  const raw = JSON.stringify(row)
  sql.prepare('UPDATE matches SET state = ? WHERE id = ?').run(raw, id)
  const first = await send(db, { type: 'read', token: guest, id })
  assert.equal(first.side, 'b')
  assert.equal(first.hash, '#3o8.')
  assert.equal(sql.prepare('SELECT state FROM matches').get()?.state, raw)
  // The old g1 square was empty, so h1-g1 remains a legal rook move.
  const rook = { type: 'move', move: { from: 63, to: 62, jump: false } }
  const moved = await send(db, { type: 'act', token: host, id, rev, action: rook })
  assert.equal(moved.side, 'w')
  assert.equal(moved.setup, 'old')
  assert.deepEqual(decodeReplay(moved.hash)?.moves, [rook.move])
  assert.equal((await send(db, { type: 'read', token: guest, id })).hash, moved.hash)
})

test('a stalled request body cannot hold the room API or create a room', async (t) => {
  const { db, sql } = setup(t)
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const stream = new ReadableStream({
    start(controller) {
      controller.enqueue(new TextEncoder().encode(JSON.stringify(create)))
    },
  })
  const pending = handleRoom(new Request(url, {
    method: 'POST',
    headers: { origin, 'content-type': 'application/json' },
    body: stream,
    duplex: 'half',
  } as RequestInit), db)
  await new Promise((resolve) => setImmediate(resolve))
  t.mock.timers.tick(5001)
  const result = await Promise.race([pending, new Promise<null>((r) => setImmediate(() => r(null)))])
  assert.equal(result?.status, 408)
  assert.equal(sql.prepare('SELECT count(*) AS n FROM matches').get()?.n, 0)
})

test('creation and polling bursts return safe retry advice without a write on each poll', async (t) => {
  const { db, sql } = setup(t)
  let now = 1_000
  t.mock.method(Date, 'now', () => now)
  const created = await Promise.all(
    Array.from({ length: limits.create.burst }, () => send(db, create)),
  )
  const denied = await handleRoom(request(create), db)
  assert.equal(denied.status, 429)
  assert.equal(denied.headers.get('retry-after'), '30')
  assert.equal(denied.headers.get('cache-control'), 'no-store')
  now += limits.create.interval
  await send(db, create)
  now += limits.idle
  const poll = { type: 'read', token: host, id: created[0].id }
  const changes = () => sql.prepare('SELECT total_changes() AS n').get()?.n
  const before = changes()
  for (let i = 0; i < limits.request.burst; i++) await send(db, poll)
  const limited = await handleRoom(request(poll), db)
  assert.equal(limited.status, 429)
  assert.equal(limited.headers.get('retry-after'), '1')
  assert.equal(changes(), before)
  now += limits.request.interval
  assert.equal((await send(db, poll)).rev, 1)
})

test('only valid seat mutations spend the shared room budget, and denied turns stay uncommitted', async (t) => {
  const { db, sql } = setup(t)
  let now = 1000
  t.mock.method(Date, 'now', () => now)
  const { id } = await send(db, create)
  const joined = await send(db, { type: 'join', id, token: guest })
  let rev = joined.rev
  const action = (token: string, type: string) => ({
    type: 'act',
    id,
    token,
    rev,
    action: { type },
  })
  now += 5_000
  for (let i = 0; i < limits.write.burst + 1; i++) {
    assert.equal((await handleRoom(request(action(third, 'draw')), db)).status, 403)
    await send(db, { type: 'join', id, token: guest })
  }
  for (let i = 0; i < limits.write.burst; i++) {
    rev = (await send(db, action(host, 'draw'))).rev
    rev = (await send(db, action(guest, 'decline'))).rev
  }
  const before = sql.prepare('SELECT * FROM matches').get()
  const denied = await route(request(action(host, 'draw')), db, new ClientLimits())
  assert.equal(denied.status, 429)
  assert.equal(denied.headers.get('retry-after'), '1')
  assert.deepEqual(sql.prepare('SELECT * FROM matches').get(), before)
  now += limits.write.interval
  assert.equal((await send(db, action(host, 'draw'))).rev, rev + 1)
})

test('two isolates racing for the final room slot cannot evict a live game or exceed capacity', async (t) => {
  const { db, sql } = setup(t)
  const active = await send(db, create)
  sql
    .prepare(
      `WITH RECURSIVE n(i) AS (
    VALUES (1) UNION ALL SELECT i + 1 FROM n WHERE i < ?
  ) INSERT INTO matches SELECT 'occupied-' || i, 1, '{}', ? FROM n`,
    )
    .run(limits.rooms - 2, Date.now() + 60_000)
  const responses = await Promise.all(
    [new ClientLimits(), new ClientLimits()].map((traffic) => route(request(create), db, traffic)),
  )
  assert.deepEqual(responses.map((r) => r.status).sort(), [200, 429])
  assert.equal(sql.prepare('SELECT count(*) AS n FROM matches').get()?.n, limits.rooms)
  assert.equal((await send(db, { type: 'read', id: active.id, token: host })).side, 'w')
})

test('upgrading an existing database preserves games and prunes spent counters in bounded batches', async (t) => {
  const { db, sql: fixture } = setup(t)
  const { id } = await send(db, create)
  const before = fixture.prepare('SELECT * FROM matches WHERE id = ?').get(id)!
  const sql = new DatabaseSync(':memory:')
  t.after(() => sql.close())
  sql.exec(readFileSync(new URL('../drizzle/0000_matches.sql', import.meta.url), 'utf8'))
  sql
    .prepare('INSERT INTO matches (id, rev, state, expires_at) VALUES (?, ?, ?, ?)')
    .run(before.id, before.rev, before.state, before.expires_at)
  // Apply 0001 to a pre-existing room, then confirm a local restart is safe too.
  sql.exec(readFileSync(new URL('../drizzle/0001_room_limits.sql', import.meta.url), 'utf8'))
  const reopened = localDatabase(sql)
  assert.deepEqual(sql.prepare('SELECT * FROM matches WHERE id = ?').get(id), before)
  assert.equal((await send(reopened, { type: 'read', id, token: host })).side, 'w')
  const add = sql.prepare('INSERT INTO room_limits VALUES (?, ?)')
  for (let i = 0; i < 70; i++) add.run('expired-' + i, 0)
  add.run('active', Date.now() + 60_000)
  await send(reopened, create)
  assert.equal(sql.prepare('SELECT count(*) AS n FROM room_limits WHERE ready_at = 0').get()?.n, 6)
  assert.ok(sql.prepare("SELECT * FROM room_limits WHERE bucket = 'active'").get())
})
