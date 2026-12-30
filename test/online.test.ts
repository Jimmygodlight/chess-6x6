import assert from 'node:assert/strict'
import test, { type TestContext } from 'node:test'
import { setImmediate } from 'node:timers/promises'
import { Online, lastRoom, temporarySeat } from '../src/online.ts'
import { RoomError, type LiveView, type RoomRequest } from '../src/protocol.ts'

const host = '1'.repeat(32)
const invite = '2'.repeat(32)
const settings = { variant: 'once', size: 8, color: 'w', clock: 'none' } as const

function room(overrides: Partial<LiveView> = {}) {
  const guest = overrides.side === null
  return Response.json({
    id: host,
    side: 'w',
    rev: guest ? 0 : 1,
    round: 1,
    asOf: 100,
    phase: 'waiting',
    host: 'w',
    variant: 'once',
    size: 8,
    setup: 'standard',
    turn: 'w',
    hash: guest ? '' : '#4o8s.',
    clock: 'none',
    remaining: { w: 0, b: 0 },
    result: !guest && overrides.phase === 'finished' ? { winner: 'b', reason: 'resign' } : null,
    rematch: null,
    drawOffer: null,
    ...overrides,
  } satisfies LiveView)
}

function setup(t: TestContext) {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] })
  const tab = Object.assign(new EventTarget(), { hidden: false })
  const data = new Map<string, string>()
  const calls: RoomRequest[] = []
  const replies: (Response | Promise<Response>)[] = []
  const views: LiveView[] = []
  const statuses: string[] = []
  const client = new Online(
    (v) => views.push(v),
    (s) => statuses.push(s),
  )
  const globals = {
    document: tab,
    window: new EventTarget(),
    localStorage: {
      getItem: (key: string) => data.get(key) ?? null,
      setItem: (key: string, value: string) => data.set(key, value),
      removeItem: (key: string) => data.delete(key),
    },
    fetch: async (url: string, options: RequestInit) => {
      assert.equal(url, '/api/room')
      assert.equal(options.method, 'POST')
      assert.equal(options.mode, 'same-origin')
      assert.equal(options.redirect, 'error')
      assert.equal(options.credentials, 'omit')
      assert.equal(options.referrerPolicy, 'strict-origin')
      assert.equal(options.cache, 'no-store')
      calls.push(JSON.parse(String(options.body)))
      return replies.shift() ?? room()
    },
  }
  t.after(() => client.close())
  for (const [key, value] of Object.entries(globals)) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, key)
    Object.defineProperty(globalThis, key, { configurable: true, value })
    t.after(() => {
      if (previous) Object.defineProperty(globalThis, key, previous)
      else Reflect.deleteProperty(globalThis, key)
    })
  }
  const delayed = () => {
    let reply!: (response: Response) => void
    replies.push(
      new Promise((resolve) => {
        reply = resolve
      }),
    )
    return reply
  }
  const tick = async (ms: number) => {
    t.mock.timers.tick(ms)
    await setImmediate()
  }
  return { client, calls, views, statuses, replies, tick, tab, delayed, data }
}

test('opening an invite only reads, explicit join persists a separate room secret', async (t) => {
  const { client, calls, replies } = setup(t)
  await client.create(settings)
  assert.equal(lastRoom(), host)
  assert.match(calls[0].token, /^[0-9a-f]{32}$/)
  replies.push(room({ id: invite, side: null }))
  await client.open(invite)
  assert.equal(lastRoom(), host)
  assert.equal(calls[1].type, 'read')
  assert.notEqual(calls[1].token, calls[0].token)
  replies.push(room({ id: invite, side: 'b', phase: 'playing' }))
  await client.join()
  assert.equal(lastRoom(), invite)
  assert.equal(calls[2].type, 'join')
  client.close()
  replies.push(room({ id: invite, side: 'b', phase: 'playing' }))
  await client.open(invite)
  assert.equal(calls[3].type, 'read')
  assert.equal(calls[3].token, calls[2].token)
  replies.push(room({ phase: 'cancelled' }))
  await client.open(host)
  assert.equal(lastRoom(), invite)
  assert.equal(calls[4].token, calls[0].token)
})

test('stale polls and replies after leaving cannot replace a newer view', async (t) => {
  const { client, calls, views, replies, tick, delayed } = setup(t)
  await client.open(host)
  const slow = delayed()
  await tick(1300)
  replies.push(room({ rev: 2, phase: 'playing' }))
  await client.act(1, { type: 'draw' })
  slow(room())
  await tick(50)
  const late = delayed()
  await tick(1300)
  client.close()
  late(room({ rev: 3 }))
  await tick(60_000)
  assert.deepEqual(
    views.map((v) => v.rev),
    [1, 2],
  )
  assert.deepEqual(
    calls.map((c) => c.type),
    ['read', 'read', 'act', 'read'],
  )
})

test('after connection loss back off, retry only a read, and slow down in background', async (t) => {
  const { client, calls, statuses, replies, tab, tick } = setup(t)
  await client.open(host)
  replies.push(Response.json({ error: 'Offline' }, { status: 503 }))
  await assert.rejects(
    client.act(1, { type: 'resign' }),
    (e) => e instanceof RoomError && e.status === 503,
  )
  await tick(1500)
  assert.equal(calls.length, 2)
  replies.push(room({ phase: 'finished', rev: 2 }))
  await tick(1000)
  assert.equal(calls[2].type, 'read')
  assert.deepEqual(statuses, ['connecting', 'online', 'offline', 'online'])
  await tick(2000)
  assert.equal(calls.length, 3)
  tab.hidden = true
  tab.dispatchEvent(new Event('visibilitychange'))
  await tick(6000)
  assert.equal(calls.length, 3)
  tab.hidden = false
  tab.dispatchEvent(new Event('visibilitychange'))
  await tick(1)
  assert.equal(calls.length, 4)
})

test('a revision conflict refreshes the view, then cancellation ends polling', async (t) => {
  const { client, calls, replies, views, tick } = setup(t)
  await client.open(host)
  replies.push(Response.json({ error: 'Game changed' }, { status: 409 }))
  await assert.rejects(client.act(1, { type: 'cancel' }), {
    message: 'The game changed. Refresh and try again.',
    status: 409,
  })
  replies.push(room({ phase: 'cancelled', rev: 2 }))
  await tick(1)
  assert.equal(views.at(-1)?.phase, 'cancelled')
  assert.equal(lastRoom(), null)
  await tick(60_000)
  assert.deepEqual(
    calls.map((c) => c.type),
    ['read', 'act', 'read'],
  )
})

test('unknown API fields and error text never reach the game or expose the seat', async (t) => {
  const { client, calls, views, replies } = setup(t)
  await client.open(host)
  const token = calls[0].token
  const clean = await room({ phase: 'finished', rev: 2 }).json()
  replies.push(
    Response.json({
      ...clean,
      token,
      remaining: { ...clean.remaining, extra: token },
      result: { ...clean.result, extra: token },
    }),
  )
  await client.act(1, { type: 'resign' })
  assert.deepEqual(views.at(-1), clean)
  assert.ok(!JSON.stringify(client).includes(token))
  replies.push(Response.json({ error: 'Details: ' + token }, { status: 409 }))
  await assert.rejects(
    client.act(2, { type: 'rematch' }),
    (e) => e instanceof RoomError && e.status === 409 && !e.message.includes(token),
  )
})

test('reject malformed or mismatched room data before saving or displaying it', async (t) => {
  const { client, replies, views, data } = setup(t)
  const valid = await room().json()
  for (const fields of [
    { id: invite },
    { round: '<unknown>' },
    { rev: -1 },
    { remaining: { w: -1, b: 0 } },
    { host: 'unknown' },
    { variant: 'unknown' },
    { clock: 'unknown' },
    { size: '8' },
    { setup: '960' },
    { setup: 200 },
    { setup: 960 },
    { setup: 9.1 },
    { setup: 'old' },
    { setup: 4, hash: '#4o8r005.' },
    { rematch: 'unknown' },
    { turn: 'b' },
    { hash: '#4o7s.' },
    { hash: '#4o8s.AA' },
    { hash: '#4n8s.' },
    { phase: 'finished', result: { winner: 'w', reason: 'unknown' } },
    { side: null, rev: 0, hash: '#4o8s.' },
    { extra: 'x'.repeat(8200) },
  ]) {
    replies.push(Response.json({ ...valid, ...fields }))
    await assert.rejects(client.open(host), { status: 502 })
  }
  replies.push(new Response(JSON.stringify(valid)))
  await assert.rejects(client.open(host), { status: 502 })
  assert.equal(views.length, 0)
  assert.equal(data.size, 0)
})

test('never accept a seat secret as a shareable room ID', async (t) => {
  const { client, delayed, calls, data, views } = setup(t)
  const respond = delayed()
  const create = client.create(settings)
  respond(room({ id: calls[0].token }))
  await assert.rejects(create, { status: 502 })
  assert.equal(views.length, 0)
  assert.equal(data.size, 0)
})

test('only a confirmed expiration clears a matching seat, preserving other rooms', async (t) => {
  const { client, data, replies, calls, tick, statuses } = setup(t)
  await client.open(host)
  replies.push(room({ id: invite }))
  await client.open(invite)
  const key = 'knight-v1-seat-' + invite
  for (const response of [
    new Response('Not found', { status: 404 }),
    Response.json({ error: 'Invalid request origin.' }, { status: 403 }),
    Response.json({ error: 'Server unavailable.' }, { status: 503 }),
    Response.json({ error: 'Busy.' }, { status: 429 }),
  ]) {
    replies.push(response)
    await assert.rejects(client.open(invite), RoomError)
    assert.equal(data.get(key), calls[1].token)
    assert.equal(lastRoom(), invite)
  }
  replies.push(Response.json({ error: 'Invitation not found or expired.' }, { status: 404 }))
  await assert.rejects(client.open(invite), { status: 404 })
  assert.equal(statuses.at(-1), 'expired')
  assert.equal(lastRoom(), null)
  assert.equal(data.has(key), false)
  assert.equal(data.get('knight-v1-seat-' + host), calls[0].token)
  const count = calls.length
  await tick(90_000)
  assert.equal(calls.length, count)
})

test('a failed join removes its own provisional seat, never a newer seat from another tab', async (t) => {
  const { client, data, replies, delayed } = setup(t)
  const key = 'knight-v1-seat-' + host
  const full = () => Response.json({ error: 'Both seats are taken.' }, { status: 409 })
  replies.push(room({ side: null }))
  await client.open(host)
  replies.push(full())
  await assert.rejects(client.join(), { status: 409 })
  assert.equal(data.has(key), false)
  const respond = delayed()
  const pending = client.join()
  assert.ok(data.has(key))
  const other = 'a'.repeat(32)
  data.set(key, other)
  respond(full())
  await assert.rejects(pending, { status: 409 })
  assert.equal(data.get(key), other)
})

test('a lost join reply retains the seat for reconnection, then a full unseated view retires it', async (t) => {
  const { client, data, replies, calls } = setup(t)
  const key = 'knight-v1-seat-' + host
  replies.push(room({ side: null }))
  await client.open(host)
  replies.push(Response.json({}, { status: 503 }))
  await assert.rejects(client.join(), { status: 503 })
  assert.equal(data.get(key), calls[1].token)
  replies.push(room({ side: null, phase: 'playing' }))
  await client.open(host)
  assert.equal(calls[2].token, calls[1].token)
  assert.equal(data.has(key), false)
})

test('a second join during a seat claim cannot replace the credentials of the first', async (t) => {
  const { client, data, replies, calls, tick, delayed } = setup(t)
  const key = 'knight-v1-seat-' + host
  replies.push(room({ side: null }))
  await client.open(host)
  const respond = delayed()
  const joining = client.join()
  const claimed = calls[1].token
  data.set(key, 'b'.repeat(32))
  await assert.rejects(client.join(), { status: 409 })
  respond(room({ side: 'b', phase: 'playing', rev: 2 }))
  await joining
  assert.equal(data.get(key), claimed)
  replies.push(room({ side: 'b', phase: 'playing', rev: 2 }))
  await tick(1200)
  assert.equal(calls[2].token, claimed)
})

test('a lost join acknowledgement checks the original seat before adopting another tab’s key', async (t) => {
  const { client, data, replies, calls, tick, views } = setup(t)
  const key = 'knight-v1-seat-' + host
  replies.push(room({ side: null }))
  await client.open(host)
  replies.push(Response.json({}, { status: 503 }))
  await assert.rejects(client.join(), { status: 503 })
  const claimed = calls[1].token
  data.set(key, 'b'.repeat(32))
  replies.push(Response.json({}, { status: 503 }))
  await tick(2400)
  replies.push(room({ phase: 'playing', side: 'b', rev: 2 }))
  await tick(4800)
  assert.deepEqual(calls.slice(2).map(c => [c.type, c.token]), [['read', claimed], ['read', claimed]])
  assert.equal(views.at(-1)?.side, 'b')
  assert.equal(data.get(key), claimed)
  assert.equal(lastRoom(), host)
})

test('a lost join that did not claim a seat still picks up the winner from another tab', async (t) => {
  const { client, data, replies, calls, tick, views } = setup(t)
  const key = 'knight-v1-seat-' + host
  replies.push(room({ side: null }))
  await client.open(host)
  replies.push(Response.json({}, { status: 503 }))
  await assert.rejects(client.join(), { status: 503 })
  const winner = 'a'.repeat(32)
  data.set(key, winner)
  replies.push(room({ phase: 'playing', side: null }), room({ phase: 'playing', side: 'b', rev: 2 }))
  await tick(2400)
  await tick(1)
  assert.equal(calls[2].token, calls[1].token)
  assert.equal(calls[3].token, winner)
  assert.equal(data.get(key), winner)
  assert.deepEqual(views.map(v => v.phase), ['waiting', 'playing'])
  assert.equal(views.at(-1)?.side, 'b')
})

test('blocked storage retains a valid seat in this tab until cancellation', async (t) => {
  const { client, replies, calls } = setup(t)
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    get() {
      throw Error('Storage access denied')
    },
  })
  await client.create(settings)
  assert.equal(temporarySeat(host), true)
  client.close()
  assert.equal(lastRoom(), host)
  await client.open(host)
  assert.equal(calls[1].token, calls[0].token)
  replies.push(Response.json({ error: 'This invitation was cancelled.' }, { status: 410 }))
  await assert.rejects(client.act(1, { type: 'cancel' }), { status: 410 })
  assert.equal(lastRoom(), null)
  assert.equal(temporarySeat(host), false)
})

test('seated replay updates remain playable through a jump, result and color swap', async (t) => {
  const { client, replies, views, tick } = setup(t)
  await client.create(settings)
  replies.push(room({ phase: 'playing', rev: 2 }))
  await tick(1200)
  const played = { phase: 'playing', rev: 3, turn: 'b', hash: '#4o8s._u' } as const
  replies.push(room(played))
  await client.act(2, { type: 'move', move: { from: 63, to: 46, jump: true } })
  replies.push(room({ ...played, phase: 'finished', rev: 4, result: { winner: 'w', reason: 'resign' } }))
  await tick(1200)
  assert.equal(views.at(-1)?.result?.winner, 'w')
  replies.push(room({ phase: 'playing', rev: 6, side: 'b', host: 'b', round: 2 }))
  await client.act(4, { type: 'rematch' })
  assert.equal(views.at(-1)?.round, 2)
  assert.equal(views.at(-1)?.side, 'b')
})

test('a full room stops public polling and the other tab can still restore a seat', async (t) => {
  const { client, calls, views, replies, tick, data } = setup(t)
  for (let i = 0; i < 51; i++) replies.push(room({ phase: 'playing', side: null }))
  await client.open(host)
  for (let i = 0; i < 50; i++) await tick(1200)
  assert.equal(calls.length, 1)
  const key = 'knight-v1-seat-' + host
  data.set(key, 'b'.repeat(32))
  replies.length = 0
  replies.push(room({ phase: 'playing', side: 'b', rev: 2 }))
  window.dispatchEvent(Object.assign(new Event('storage'), { key }))
  await tick(1)
  assert.equal(calls[1]?.type, 'read')
  assert.equal(calls[1]?.token, data.get(key))
  assert.equal(views.at(-1)?.side, 'b')
  assert.equal(lastRoom(), host)
})

test('a provisional seat written in another tab survives the read already in flight', async (t) => {
  const { client, calls, views, replies, tick, data, delayed } = setup(t)
  const resolve = delayed()
  const pending = client.open(host)
  const key = 'knight-v1-seat-' + host
  data.set(key, 'a'.repeat(32))
  window.dispatchEvent(Object.assign(new Event('storage'), { key }))
  replies.push(room({ phase: 'playing', side: 'b', rev: 2 }))
  resolve(room({ phase: 'playing', side: null }))
  await pending
  await tick(1)
  assert.equal(calls.length, 2)
  assert.equal(calls[1].token, data.get(key))
  assert.equal(views.at(-1)?.side, 'b')
})

test('429 Retry-After delays the next automatic read even on a visibility change', async (t) => {
  const { client, calls, replies, tick, tab } = setup(t)
  await client.open(host)
  replies.push(Response.json({}, { status: 429, headers: { 'retry-after': '15' } }))
  await tick(1200)
  tab.dispatchEvent(new Event('visibilitychange'))
  await tick(14_999)
  assert.equal(calls.length, 2)
  await tick(1)
  assert.equal(calls[2]?.type, 'read')
})

test('a stalled response body times out, then only reads retry', async (t) => {
  const { client, replies, tick, statuses, calls } = setup(t)
  await client.open(host)
  replies.push(new Response(new ReadableStream(), { headers: { 'content-type': 'application/json' } }))
  const sent = client.act(1, { type: 'cancel' })
  const rejected = assert.rejects(sent, { status: 503 })
  await tick(10_001)
  assert.equal(statuses.at(-1), 'offline')
  await rejected
  await tick(2400)
  assert.deepEqual(
    calls.map((c) => c.type),
    ['read', 'act', 'read'],
  )
  assert.equal(statuses.at(-1), 'online')
})

test('the same revision cannot rewrite the game or silently change its seat', async (t) => {
  const { client, replies, tick, statuses, views } = setup(t)
  replies.push(room({ phase: 'playing', rev: 2 }))
  await client.open(host)
  replies.push(room({ phase: 'playing', rev: 2, turn: 'b', hash: '#4o8s._u' }))
  await tick(1200)
  assert.equal(statuses.at(-1), 'offline')
  assert.equal(views.length, 1)
  replies.push(room({ phase: 'playing', side: 'b', rev: 3 }))
  await tick(2400)
  assert.equal(views.length, 1)
  assert.equal(lastRoom(), host)
})

test('double create keeps the original pending invitation and makes one request', async (t) => {
  const { client, delayed, calls, views } = setup(t)
  const reply = delayed()
  const first = client.create(settings)
  await assert.rejects(client.create(settings), { status: 409 })
  reply(room())
  await first
  assert.equal(views.length, 1)
  assert.equal(calls.length, 1)
})

test('a mutation needs an advanced revision, reconnecting reads cannot drop a known seat', async (t) => {
  const { client, replies, statuses, views, tick } = setup(t)
  replies.push(room({ phase: 'playing', rev: 2 }))
  await client.open(host)
  replies.push(room({ phase: 'playing', rev: 2 }))
  await assert.rejects(client.act(2, { type: 'resign' }), { status: 502 })
  replies.push(room({ phase: 'playing', side: null }))
  await tick(2400)
  assert.equal(views.length, 1)
  assert.equal(statuses.at(-1), 'offline')
  assert.equal(lastRoom(), host)
  replies.push(room({ phase: 'finished', rev: 3 }))
  await tick(4800)
  assert.equal(statuses.at(-1), 'online')
  assert.equal(views.at(-1)?.result?.reason, 'resign')
})

test('closing while a transport ignores abort settles the operation and never schedules a poll', async (t) => {
  const { client, delayed, statuses, tick, calls } = setup(t)
  delayed()
  const open = client.open(host)
  client.close()
  await open
  await tick(60_000)
  assert.deepEqual(statuses, ['connecting'])
  assert.equal(calls.length, 1)
})
