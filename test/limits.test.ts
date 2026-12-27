import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import { ClientLimits, LimitError, limits, reserve } from '../server/limits.ts'
import { localDatabase } from '../server/local.ts'

function source(ip: string, edge = true) {
  const req = new Request('https://example.org/api/room', {
    headers: { 'cf-connecting-ip': ip, 'x-forwarded-for': ip, 'x-real-ip': ip },
  })
  if (edge) Object.defineProperty(req, 'cf', { value: { colo: 'SYD' } })
  return req
}

async function admissions(attempts: number, take: () => Promise<void>) {
  const results = await Promise.allSettled(Array.from({ length: attempts }, take))
  for (const result of results) {
    if (result.status === 'rejected') {
      assert.ok(result.reason instanceof LimitError)
      assert.equal(result.reason.status, 429)
      assert.ok(Number(result.reason.retryAfter) >= 1)
    }
  }
  return results.filter((result) => result.status === 'fulfilled').length
}

test('concurrent requests spend the same credit and refill at the configured interval', async (t) => {
  let now = 1000
  t.mock.method(Date, 'now', () => now)
  const traffic = new ClientLimits()
  const client = source('192.0.2.1')
  for (const kind of ['request', 'create'] as const) {
    const { burst, interval } = limits[kind]
    const take = () => traffic.take(client, kind)
    assert.equal(await admissions(burst + 4, take), burst)
    now += interval - 1
    await assert.rejects(take(), LimitError)
    now++
    assert.equal(await admissions(2, take), 1)
    await traffic.take(source('192.0.2.2'), kind)
  }
})

test('untrusted forwarding headers cannot create new buckets, and IPv6 privacy addresses share a /64', async (t) => {
  t.mock.method(Date, 'now', () => 1000)
  const traffic = new ClientLimits()
  for (let i = 0; i < limits.create.burst; i++) {
    await traffic.take(source('192.0.2.' + i, false), 'create')
    await traffic.take(source('2001:db8::' + i), 'create')
  }
  await assert.rejects(traffic.take(source('198.51.100.1', false), 'create'), LimitError)
  await assert.rejects(traffic.take(source('2001:0db8:0:0::f'), 'create'), LimitError)
  await traffic.take(source('2001:db8:0:1::1'), 'create')
  assert.equal(traffic.size, 3)
})

test('the bounded client map ages out idle entries without evicting active budgets on overflow', async (t) => {
  let now = 1_000
  t.mock.method(Date, 'now', () => now)
  const traffic = new ClientLimits()
  const first = source('192.0.2.10')
  const { burst } = limits.create
  for (let i = 0; i < burst; i++) await traffic.take(first, 'create')
  for (let i = 1; i < limits.clients; i++) {
    await traffic.take(source(`2001:db8:${i.toString(16)}::1`), 'request')
  }
  assert.equal(traffic.size, limits.clients)
  for (let i = 0; i < burst; i++) await traffic.take(source('198.51.100.' + i), 'create')
  await assert.rejects(traffic.take(source('198.51.100.250'), 'create'), LimitError)
  await assert.rejects(traffic.take(first, 'create'), LimitError)
  assert.equal(traffic.size, limits.clients)
  now += limits.idle
  await traffic.take(first, 'create')
  assert.ok(traffic.size < limits.clients)
})

test('shared SQLite credits are atomic, independent by room and seat, and persist across reopening', async (t) => {
  const sql = new DatabaseSync(':memory:')
  t.after(() => sql.close())
  const db = localDatabase(sql)
  const now = 10_000
  const { burst, interval } = limits.globalCreate
  assert.equal(await admissions(burst + 10, () => reserve(db, now)), burst)
  const reopened = localDatabase(sql)
  await assert.rejects(reserve(reopened, now + interval - 1), LimitError)
  await reserve(reopened, now + interval)
  const white = { id: 'a'.repeat(32), side: 'w' } as const
  assert.equal(await admissions(20, () => reserve(db, now, white)), limits.write.burst)
  await assert.rejects(reserve(reopened, now, white), LimitError)
  await reserve(reopened, now, { ...white, side: 'b' })
  await reserve(reopened, now, { ...white, id: 'b'.repeat(32) })
  await reserve(reopened, now + limits.write.interval, white)
  assert.equal(sql.prepare('SELECT count(*) AS n FROM room_limits').get()?.n, 4)
})
