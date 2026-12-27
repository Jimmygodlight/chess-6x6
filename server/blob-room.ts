import { RoomError, type GameOptions, type RoomRequest } from '../src/protocol.ts'
import { newRoomId, roomResponse, seatKey, ttl, ttlDays } from './api.ts'
import { ClientLimits, debit, LimitError, limits } from './limits.ts'
import { act, createMatch, joinMatch, restoreMatch, tick, view, type Match } from './match.ts'

/** Private, uncached reads. A null precondition means create-only. An existing
 * file can only be replaced when its current ETag matches ifMatch. Return
 * false for a failed precondition and throw on all other storage errors. */
export interface BlobStore {
  get(path: string): Promise<{ text: string; etag: string } | null>
  put(path: string, text: string, ifMatch: string | null, ttlDays?: number): Promise<boolean>
}

type Snapshot = {
  match: Match
  expiresAt: number
  readyAt: { w: number; b: number }
}

const namespace = 'rankshift/v1/'
const budgetPath = namespace + 'create.json'
const clients = new ClientLimits()
const conflict = () => new RoomError('The game changed. Refresh and try again.', 409)

// The mapping is part of the v1 storage format. At most 2,048 private game
// objects exist. Always compare the full invitation ID before granting access.
function slot(id: string) {
  return namespace + (Number.parseInt(id.slice(0, 4), 16) % 2048) + '.json'
}

async function read(store: BlobStore, path: string) {
  const blob = await store.get(path)
  if (blob !== null && (typeof blob.etag !== 'string' || !blob.etag.trim() || blob.etag.trim() === '*'))
    throw new Error('Missing storage precondition')
  return blob
}

function snapshot(text: string): Snapshot {
  const state: Snapshot = JSON.parse(text)
  if (
    !Number.isSafeInteger(state.expiresAt) ||
    !Number.isSafeInteger(state.readyAt.w) ||
    !Number.isSafeInteger(state.readyAt.b) ||
    typeof state.match.id !== 'string' || !/^[0-9a-f]{32}$/.test(state.match.id)
  ) throw new Error('Invalid room snapshot')
  return state
}

// This counter coordinates creators across instances. Only this idempotent
// reservation calculation can retry on a conflict. Never retry a player's move.
async function reserveCreation(store: BlobStore) {
  for (let attempt = 0; attempt < 3; attempt++) {
    const prior = await read(store, budgetPath)
    const readyAt = prior ? JSON.parse(prior.text) : 0
    if (!Number.isSafeInteger(readyAt)) throw new Error('Invalid room budget')
    const next = debit(readyAt, Date.now(), limits.globalCreate)
    if (await store.put(budgetPath, JSON.stringify(next), prior?.etag ?? null)) return
  }
  throw new LimitError(1000)
}

async function create(store: BlobStore, secret: string, options: GameOptions) {
  await reserveCreation(store)
  // Bounded random placement avoids listing the store. Near capacity a
  // request can fail early. Expired objects are reclaimed only via CAS.
  for (let attempt = 0; attempt < 8; attempt++) {
    const id = newRoomId(secret)
    const path = slot(id)
    const prior = await read(store, path)
    if (prior) {
      const old = snapshot(prior.text)
      if (old.expiresAt > Date.now() || old.match.id === id) continue
    }
    const token = await seatKey(id, secret)
    const now = Date.now()
    const match = createMatch(id, token, options, now)
    const state: Snapshot = { match, expiresAt: now + ttl, readyAt: { w: 0, b: 0 } }
    if (await store.put(path, JSON.stringify(state), prior?.etag ?? null, ttlDays)) {
      return view(match, token, now)
    }
  }
  throw new LimitError(60_000, 'Room capacity reached. Please try again later.')
}

async function handle(body: RoomRequest, store: BlobStore) {
  if (body.type === 'create') return create(store, body.token, body.options)
  const path = slot(body.id)
  const prior = await read(store, path)
  const state = prior && snapshot(prior.text)
  const now = Date.now()
  if (!prior || !state || state.match.id !== body.id || state.expiresAt <= now)
    throw new RoomError('Invitation not found or expired.', 404)

  const token = await seatKey(body.id, body.token)
  const stored = restoreMatch(state.match)
  const current = tick(stored, now)
  // A flag fall is final even when the triggering action is stale or invalid.
  // Otherwise a read (or an idempotent join) needs no write.
  let next = current
  if (current === stored) {
    if (body.type === 'join') next = joinMatch(current, token, now)
    if (body.type === 'act') next = act(current, token, body.rev, body.action, now)
    if (next !== current) {
      const side = next.players.w === token ? 'w' : 'b'
      state.readyAt[side] = debit(state.readyAt[side], now, limits.write)
    }
  }
  if (next !== stored) {
    // Commit the turn, the per-seat debit and the expiry as one CAS.
    const update: Snapshot = { match: next, expiresAt: now + ttl, readyAt: state.readyAt }
    if (!(await store.put(path, JSON.stringify(update), prior.etag, ttlDays))) throw conflict()
    if (current !== stored && body.type === 'act') throw conflict()
    if (current !== stored && body.type === 'join') joinMatch(current, token, now)
  }
  return view(next, token, now)
}

/** clientIP is supplied by the trusted hosting adapter. Client headers and
 * JSON fields cannot choose a budget. IP budgets are per function instance. */
export function handleBlobRoom(
  request: Request,
  store: BlobStore,
  clientIP?: string,
  traffic = clients,
): Promise<Response> {
  return roomResponse(request, (body) => handle(body, store), traffic, clientIP)
}
