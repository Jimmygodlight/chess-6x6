import { RoomError, type RoomRequest, type LiveView } from '../src/protocol.ts'
import {
  act,
  createMatch,
  fields,
  joinMatch,
  restoreMatch,
  tick,
  validAction,
  validOptions,
  view,
  type Match,
} from './match.ts'
import { ClientLimits, LimitError, limits, reserve } from './limits.ts'

/** The subset of D1 shared with the local SQLite harness. */
export interface Database {
  prepare(sql: string): {
    bind(...values: (number | string)[]): {
      first<T>(): Promise<T | null>
      run(): Promise<{ meta: { changes: number } }>
    }
  }
}

export const ttlDays = 7
export const ttl = ttlDays * 24 * 60 * 60 * 1000
const maxBytes = 4096
const isKey = (value: unknown): value is string =>
  typeof value === 'string' && /^[a-f0-9]{32}$/.test(value)
const clients = new ClientLimits()

function hex(bytes: Uint8Array) {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
}

// An invitation is shared publicly and must never double as a seat credential.
function isSeatToken(value: unknown, id: string): value is string {
  return isKey(value) && value !== id
}

export function newRoomId(token: string) {
  for (let attempt = 0; attempt < 2; attempt++) {
    const id = hex(crypto.getRandomValues(new Uint8Array(16)))
    if (id !== token) return id
  }
  throw new Error('Could not generate an independent room ID')
}

export async function seatKey(id: string, token: string) {
  // Scope the digest to this invitation, even if a browser reuses a token.
  const data = new TextEncoder().encode(id + ':' + token)
  return hex(new Uint8Array(await crypto.subtle.digest('SHA-256', data)))
}

async function parse(request: Request): Promise<RoomRequest> {
  if (request.method !== 'POST') throw new RoomError('Use POST for room requests.', 405)
  const url = new URL(request.url)
  if (url.search) throw new RoomError('Unexpected query parameters.')
  const origin = request.headers.get('origin')
  const site = request.headers.get('sec-fetch-site')
  // A no-referrer policy may suppress Origin, but a browser still supplies
  // trustworthy Fetch Metadata. Never allow an explicit foreign origin.
  const same = origin === null || origin === 'null' ? site === 'same-origin' : origin === url.origin
  if (!same || (site !== null && site !== 'same-origin'))
    throw new RoomError('Invalid request origin.', 403)
  const type = request.headers.get('content-type') ?? ''
  const encoding = request.headers.get('content-encoding') ?? 'identity'
  if (
    !/^application\/json(?:\s*;\s*charset\s*=\s*(?:utf-8|"utf-8"))?$/i.test(type) ||
    encoding.toLowerCase() !== 'identity'
  )
    throw new RoomError('Expected UTF-8 JSON.', 415)
  const declared = request.headers.get('content-length')
  if (declared !== null && !/^\d+$/.test(declared)) throw new RoomError('Invalid request size.')
  if (Number(declared) > maxBytes) throw new RoomError('Request too large.', 413)

  // Bound the body even when there is no Content-Length.
  const reader = request.body?.getReader()
  if (!reader) throw new RoomError('Missing request body.')
  const bytes = new Uint8Array(maxBytes)
  let length = 0
  let timedOut = false
  // Cancelling a stream resolves a pending read as done. Never accept a
  // partially received body, even if its current bytes happen to parse.
  const deadline = setTimeout(() => {
    timedOut = true
    void reader.cancel().catch(() => {})
  }, 5_000)
  try {
    for (;;) {
      const { done, value } = await reader.read().catch(() => {
        throw new RoomError('Incomplete request.')
      })
      if (timedOut) throw new RoomError('Request timed out.', 408)
      if (done) break
      if (length + value.length > maxBytes) {
        void reader.cancel().catch(() => {})
        throw new RoomError('Request too large.', 413)
      }
      bytes.set(value, length)
      length += value.length
    }
  } finally {
    clearTimeout(deadline)
  }
  if (declared !== null && Number(declared) !== length) throw new RoomError('Invalid request size.')

  let body: unknown
  try {
    body = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, length)))
  } catch {
    throw new RoomError('Invalid JSON.')
  }
  if (
    fields(body, 'type', 'token', 'options') &&
    body.type === 'create' &&
    isKey(body.token) &&
    validOptions(body.options)
  )
    return { type: 'create', token: body.token, options: body.options }
  if (
    fields(body, 'type', 'token', 'id') &&
    (body.type === 'read' || body.type === 'join') &&
    isKey(body.id) &&
    isSeatToken(body.token, body.id)
  )
    return { type: body.type, token: body.token, id: body.id }
  if (
    fields(body, 'type', 'token', 'id', 'rev', 'action') &&
    body.type === 'act' &&
    isKey(body.id) &&
    isSeatToken(body.token, body.id) &&
    typeof body.rev === 'number' &&
    Number.isSafeInteger(body.rev) &&
    body.rev >= 1 &&
    validAction(body.action)
  )
    return { type: 'act', token: body.token, id: body.id, rev: body.rev, action: body.action }
  throw new RoomError('Invalid room request.')
}

async function commit(db: Database, before: Match, after: Match, now: number) {
  // Compare-and-swap prevents concurrent turns or joins from overwriting
  // each other, including a timeout discovered during a read.
  const result = await db
    .prepare(
      'UPDATE matches SET state = ?, rev = ?, expires_at = ? WHERE id = ? AND rev = ? AND expires_at > ?',
    )
    .bind(JSON.stringify(after), after.rev, now + ttl, before.id, before.rev, now)
    .run()
  if (result.meta.changes !== 1)
    throw new RoomError('The game changed. Refresh and try again.', 409)
}

async function handle(body: RoomRequest, db: Database): Promise<LiveView> {
  const id = body.type === 'create' ? newRoomId(body.token) : body.id
  const token = await seatKey(id, body.token)
  if (body.type === 'create') {
    const now = Date.now()
    const match = createMatch(id, token, body.options, now)
    await reserve(db, now)
    // Bounded, indexed cleanup. Reads enforce expiration independently.
    await db
      .prepare(
        'DELETE FROM room_limits WHERE bucket IN (SELECT bucket FROM room_limits WHERE ready_at <= ? ORDER BY ready_at LIMIT 64)',
      )
      .bind(now)
      .run()
    await db
      .prepare(
        'DELETE FROM matches WHERE id IN (SELECT id FROM matches WHERE expires_at <= ? ORDER BY expires_at LIMIT 32)',
      )
      .bind(now)
      .run()
    // Count and admit in one statement, never evict unexpired games.
    const added = await db
      .prepare(
        `INSERT INTO matches (id, rev, state, expires_at)
                SELECT ?, ?, ?, ? WHERE (SELECT count(*) FROM matches) < ?`,
      )
      .bind(id, match.rev, JSON.stringify(match), now + ttl, limits.rooms)
      .run()
    if (added.meta.changes !== 1)
      throw new LimitError(60_000, 'Room capacity reached. Please try again later.')
    return view(match, token, now)
  }

  const row = await db
    .prepare('SELECT state, rev, expires_at FROM matches WHERE id = ?')
    .bind(id)
    .first<{ state: string; rev: number; expires_at: number }>()
  const now = Date.now()
  if (row && !Number.isSafeInteger(row.expires_at)) throw new Error('Inconsistent room expiry')
  if (!row || row.expires_at <= now) throw new RoomError('Invitation not found or expired.', 404)
  const stored = restoreMatch(JSON.parse(row.state))
  if (stored.id !== id || stored.rev !== row.rev) throw new Error('Inconsistent room state')
  const current = tick(stored, now)
  // A late or invalid action must not undo an already-expired clock.
  if (current !== stored) await commit(db, stored, current, now)
  let next = current
  if (body.type === 'join') next = joinMatch(current, token, now)
  if (body.type === 'act') next = act(current, token, body.rev, body.action, now)
  if (next !== current) {
    // Only a successful seat claim or an authorized legal action reaches
    // this point. Losing a CAS race can consume only this side's credit.
    const side = next.players.w === token ? 'w' : 'b'
    await reserve(db, now, { id, side })
    await commit(db, current, next, now)
  }
  return view(next, token, now)
}

/** Common HTTP boundary for both persistence implementations. Only the platform
 * adapter may supply a verified client IP, never the request JSON. */
export async function roomResponse(
  request: Request,
  run: (body: RoomRequest) => Promise<LiveView>,
  traffic = clients,
  clientIP?: string,
): Promise<Response> {
  const headers = new Headers({ 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' })
  try {
    await traffic.take(request, 'request', clientIP)
    const body = await parse(request)
    if (body.type === 'create') await traffic.take(request, 'create', clientIP)
    const game = await run(body)
    return Response.json(game, { headers })
  } catch (error) {
    const known = error instanceof RoomError
    const status = known ? error.status : 503
    if (status === 405) headers.set('Allow', 'POST')
    if (error instanceof LimitError) headers.set('Retry-After', error.retryAfter)
    const message = known ? error.message : 'Room service unavailable. Please try again.'
    return Response.json({ error: message }, { status, headers })
  }
}

export function handleRoom(request: Request, db: Database, traffic = clients): Promise<Response> {
  return roomResponse(request, (body) => handle(body, db), traffic)
}
