import assert from 'node:assert/strict'
import test from 'node:test'
import { BlobError, BlobPreconditionFailedError, type PutCommandOptions } from '@vercel/blob'
import room, { privateStore } from '../api/room.ts'
import { seatKey, ttl } from '../server/api.ts'
import { handleBlobRoom, type BlobStore } from '../server/blob-room.ts'
import { ClientLimits, limits } from '../server/limits.ts'
import type { LiveView } from '../src/protocol.ts'
import { decodeReplay } from '../src/replay.ts'

class MemoryStore implements BlobStore {
  files = new Map<string, { text: string; etag: string }>()
  reads = 0
  writes = 0

  async get(path: string) {
    this.reads++
    return this.files.get(path) ?? null
  }

  async put(path: string, text: string, ifMatch: string | null, ttlDays?: number) {
    assert.equal(ttlDays, path.endsWith('/create.json') ? undefined : 7)
    if ((this.files.get(path)?.etag ?? null) !== ifMatch) return false
    this.files.set(path, { text, etag: 'rev-' + ++this.writes })
    return true
  }

  // Force both simulated instances to read the same snapshot before either writes.
  racing(): BlobStore {
    let release!: () => void
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    let count = 0
    return {
      get: async (path) => {
        const prior = await this.get(path)
        if (++count === 2) release()
        await gate
        return prior
      },
      put: this.put.bind(this),
    }
  }
}

const host = 'a'.repeat(32)
const guest = 'b'.repeat(32)
const visitor = 'c'.repeat(32)
const options = { variant: 'once', size: 8, color: 'w', clock: 'none' }
const create = { type: 'create', token: host, options }
const ip = '192.0.2.1'
const origin = 'https://board.example'

function request(body: unknown, headers: Record<string, string> = {}) {
  return new Request(origin + '/api/room', {
    method: 'POST',
    headers: { origin, 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
  })
}

function post(store: BlobStore, body: unknown) {
  return handleBlobRoom(request(body), store, ip, new ClientLimits())
}

async function success(store: BlobStore, body: unknown): Promise<LiveView> {
  const response = await post(store, body)
  assert.equal(response.status, 200)
  assert.equal(response.headers.get('cache-control'), 'no-store')
  return (await response.json()) as LiveView
}

test('an invitation ID cannot be issued or used as a seat token', async (t) => {
  const store = new MemoryStore()
  let samples = 0
  t.mock.method(crypto, 'getRandomValues', (bytes: Uint8Array) =>
    bytes.fill(++samples === 1 ? 0xaa : 0xdd),
  )
  const { id, rev } = await success(store, create)
  assert.equal(samples, 2)
  assert.ok(id !== host)
  const { reads, writes } = store
  for (const body of [
    { type: 'read', id, token: id },
    { type: 'join', id, token: id },
    { type: 'act', id, token: id, rev, action: { type: 'cancel' } },
  ]) {
    assert.equal((await post(store, body)).status, 400)
  }
  assert.equal(store.reads, reads)
  assert.equal(store.writes, writes)
  assert.equal((await success(store, { type: 'join', id, token: guest })).side, 'b')
})

test('private snapshots keep scoped digests, polls read once and observers see no moves', async () => {
  const store = new MemoryStore()
  const { id } = await success(store, create)
  const join = { type: 'join', id, token: guest }
  const { rev } = await success(store, join)
  const move = { from: 63, to: 46, jump: true }
  const action = { type: 'move', move }
  const moved = await success(store, { type: 'act', id, token: host, rev, action })
  assert.deepEqual(decodeReplay(moved.hash)?.moves, [move])
  const raw = JSON.stringify([...store.files.values()])
  for (const token of [host, guest]) {
    assert.ok(!raw.includes(token))
    assert.ok(raw.includes(await seatKey(id, token)))
  }
  assert.ok(!raw.includes(ip))
  const { reads, writes } = store
  const poll = await success(store, { type: 'read', id, token: guest })
  assert.equal(poll.hash, moved.hash)
  assert.ok(!('players' in poll) && !('position' in poll))
  assert.equal(store.reads, reads + 1)
  const publicView = await success(store, { type: 'read', id, token: visitor })
  assert.equal(publicView.hash, '')
  assert.equal(publicView.rev, 0)
  assert.equal(publicView.side, null)
  assert.equal((await success(store, join)).rev, moved.rev)
  const unauthorized = { type: 'act', id, token: visitor, rev: moved.rev, action }
  assert.equal((await post(store, unauthorized)).status, 403)
  // Even the same physical storage slot is inaccessible with a different ID.
  const other = id.slice(0, -1) + (id.endsWith('0') ? '1' : '0')
  assert.equal((await post(store, { type: 'read', token: host, id: other })).status, 404)
  assert.equal(store.writes, writes)
})

test('two joins or two legal moves reading the same ETag can commit only one revision', async () => {
  const store = new MemoryStore()
  const { id } = await success(store, create)
  const joining = store.racing()
  const claims = await Promise.all([guest, visitor].map((token) => post(joining, { type: 'join', token, id })))
  assert.deepEqual(claims.map((r) => r.status).sort(), [200, 409])
  const token = claims[0].ok ? guest : visitor
  const moving = store.racing()
  const turns = [36, 44].map((to) => ({
    type: 'act', id, token: host, rev: 2,
    action: { type: 'move', move: { from: 52, to, jump: false } },
  }))
  const responses = await Promise.all(turns.map((turn) => post(moving, turn)))
  assert.deepEqual(responses.map((r) => r.status).sort(), [200, 409])
  const accepted = turns[responses[0].ok ? 0 : 1]
  assert.equal((await post(store, accepted)).status, 409)
  const final = await success(store, { type: 'read', token, id })
  assert.equal(final.side, 'b')
  assert.equal(final.rev, 3)
  assert.deepEqual(decodeReplay(final.hash)?.moves, [accepted.action.move])
  assert.equal(store.writes, 4) // creation credit, creation, join, turn
})

test('a late action persists flag fall and polling never renews the seven-day expiry', async (t) => {
  let now = 1_800_000_000_000
  t.mock.method(Date, 'now', () => now)
  const store = new MemoryStore()
  const timed = { ...create, options: { ...options, setup: '960', clock: '3+2' } }
  const { id, setup } = await success(store, timed)
  assert.equal(typeof setup, 'number')
  const { rev } = await success(store, { type: 'join', id, token: guest })
  now += 180_000
  const late = { type: 'act', id, token: host, rev, action: { type: 'draw' } }
  assert.equal((await post(store, late)).status, 409)
  const writes = store.writes
  now += ttl - 1
  const read = { type: 'read', id, token: guest }
  const final = await success(store, read)
  assert.equal(final.rev, rev + 1)
  assert.equal(decodeReplay(final.hash)?.setup, setup)
  assert.deepEqual(final.result, { winner: 'b', reason: 'timeout' })
  now++
  assert.equal((await post(store, read)).status, 404)
  assert.equal(store.writes, writes)
})

test('bounded placement protects occupied slots and reclaims expired slots conditionally', async (t) => {
  let now = 1_800_000_000_000
  t.mock.method(Date, 'now', () => now)
  // Distinct IDs, all mapping to the same slot.
  let serial = 0
  t.mock.method(crypto, 'getRandomValues', (bytes: Uint8Array) => {
    bytes.fill(0)
    bytes[15] = ++serial
    return bytes
  })
  const store = new MemoryStore()
  const original = await success(store, create)
  const reads = store.reads
  const full = await post(store, create)
  assert.equal(full.status, 429)
  assert.equal(full.headers.get('retry-after'), '60')
  assert.equal(store.reads - reads, 9) // one credit lookup and at most eight candidates
  const read = { type: 'read', id: original.id, token: host }
  assert.deepEqual(await success(store, read), original)
  now += ttl
  const fresh = await success(store, create)
  assert.notEqual(fresh.id, original.id)
  assert.equal(store.files.size, 2)
  assert.equal((await post(store, read)).status, 404)
  assert.deepEqual(await success(store, { ...read, id: fresh.id }), fresh)
})

test('platform client budgets are separate and global creation credits survive instance changes', async (t) => {
  t.mock.method(Date, 'now', () => 1_800_000_000_000)
  const store = new MemoryStore()
  const traffic = new ClientLimits()
  for (let i = 0; i < limits.create.burst; i++)
    assert.equal((await handleBlobRoom(request(create), store, ip, traffic)).status, 200)
  const before = store.reads
  const spoof = request(create, { 'x-forwarded-for': '192.0.2.2', 'cf-connecting-ip': '192.0.2.2' })
  assert.equal((await handleBlobRoom(spoof, store, ip, traffic)).status, 429)
  assert.equal(store.reads, before)
  assert.equal((await handleBlobRoom(request(create), store, '192.0.2.2', traffic)).status, 200)
  for (let i = limits.create.burst + 1; i < limits.globalCreate.burst - 1; i++)
    await success(store, create)
  const racing = store.racing()
  const last = await Promise.all([post(racing, create), post(racing, create)])
  assert.deepEqual(last.map((r) => r.status).sort(), [200, 429])
  assert.equal(store.files.size, limits.globalCreate.burst + 1)
  assert.equal((await post(store, create)).headers.get('retry-after'), '30')
})

test('successful actions share per-seat credits across instances without extra writes', async (t) => {
  let now = 1_800_000_000_000
  t.mock.method(Date, 'now', () => now)
  const store = new MemoryStore()
  const { id } = await success(store, create)
  let { rev } = await success(store, { type: 'join', token: guest, id })
  now += limits.write.interval
  const act = (token: string, type: string) => ({ type: 'act', id, token, rev, action: { type } })
  for (let i = 0; i < limits.write.burst; i++) {
    rev = (await success(store, act(host, 'draw'))).rev
    rev = (await success(store, act(guest, 'decline'))).rev
  }
  const { writes } = store
  assert.equal((await post(store, act(host, 'draw'))).status, 429)
  assert.equal(store.writes, writes)
  now += limits.write.interval
  assert.equal((await success(store, act(host, 'draw'))).rev, rev + 1)
})

test('malformed requests, missing ETags and private errors fail safely', async () => {
  const store = new MemoryStore()
  const foreign = request(create, { origin: 'https://foreign.example' })
  assert.equal((await room.fetch(foreign)).status, 403)
  assert.equal((await post(store, { ...create, options: { ...options, setup: 42 } })).status, 400)
  assert.equal(store.reads, 0)
  for (const etag of [' ', '*', null]) {
    const broken = {
      get: async () => {
        if (!etag) throw new Error('private detail')
        return { etag, text: '0' }
      },
      put: store.put.bind(store),
    }
    const response = await post(broken, create)
    assert.equal(response.status, 503)
    assert.ok(!(await response.text()).includes('private detail'))
  }
  assert.equal(store.writes, 0)
})

test('SDK adapter uses private origin reads and exclusively conditional writes', async () => {
  const calls: PutCommandOptions[] = []
  const pathname = 'example.json'
  const blob = { pathname, url: '', downloadUrl: '', contentType: 'application/json', contentDisposition: '', etag: '"current"' }
  const store = privateStore({
    async get(path, opts) {
      assert.equal(path, pathname)
      assert.deepEqual(opts, { access: 'private', useCache: false })
      return {
        statusCode: 200, stream: new Response('{}').body!, headers: new Headers(),
        blob: { ...blob, size: 2, uploadedAt: new Date(), cacheControl: '' },
      }
    },
    async put(path, body, opts) {
      assert.equal(path, pathname)
      calls.push(opts)
      if (body === 'collision') throw new BlobError('Blob already exists')
      if (body === 'stale') throw new BlobPreconditionFailedError()
      if (body === 'failed') throw new BlobError('service failed')
      return blob
    },
  })
  assert.deepEqual(await store.get(pathname), { text: '{}', etag: blob.etag })
  assert.ok(await store.put(pathname, '{}', null, 7))
  assert.ok(await store.put(pathname, '{}', blob.etag, 7))
  assert.equal(calls[0].allowOverwrite, false)
  assert.equal(calls[0].ifMatch, undefined)
  assert.equal(calls[1].ifMatch, blob.etag)
  for (const opts of calls) {
    assert.equal(opts.access, 'private')
    assert.equal(opts.ttlDays, 7)
    assert.equal(opts.addRandomSuffix, false)
  }
  assert.equal(await store.put(pathname, 'collision', null), false)
  assert.equal(await store.put(pathname, 'stale', blob.etag), false)
  await assert.rejects(store.put(pathname, 'failed', blob.etag), BlobError)
  assert.equal(calls.length, 5)
})

test('SDK reads and writes use the same request deadline, without a write retry on timeout', async () => {
  const deadline = new AbortController()
  const calls: string[] = []
  const store = privateStore({
    async get(_path, opts) {
      assert.equal(opts.abortSignal, deadline.signal)
      calls.push('get')
      return null
    },
    async put(_path, _text, opts) {
      assert.equal(opts.abortSignal, deadline.signal)
      calls.push('put')
      deadline.abort()
      throw deadline.signal.reason
    },
  }, deadline.signal)
  const result = await post(store, create)
  assert.equal(result.status, 503)
  assert.deepEqual(calls, ['get', 'put'])
  assert.deepEqual(await result.json(), { error: 'Room service unavailable. Please try again.' })
})
