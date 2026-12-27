import { RoomError } from '../src/protocol.ts'
import type { Color } from '../src/engine.ts'
import type { Database } from './api.ts'

// Intervals are milliseconds per replenished credit. A normal tab polls
// every 1.2 s. Leave room for a shared network and a flurry of blitz moves.
export const limits = {
  request: { burst: 64, interval: 125 },
  create: { burst: 6, interval: 30_000 },
  globalCreate: { burst: 24, interval: 30_000 },
  write: { burst: 8, interval: 500 },
  clients: 4096,
  idle: 5 * 60_000,
  rooms: 2048,
} as const

export class LimitError extends RoomError {
  retryAfter: string
  constructor(delayMs: number, message = 'Too many requests. Please wait and try again.') {
    super(message, 429)
    this.retryAfter = String(Math.max(1, Math.ceil(delayMs / 1000)))
  }
}

// Only the Cloudflare runtime attaches request.cf. Never use a forwarded
// header on the local harness or guess an address from a client proxy list.
function source(request: Request, clientIP?: string): string {
  const cf = (request as Request & { cf?: object }).cf
  const ip = clientIP ?? (cf && typeof cf === 'object' ? request.headers.get('cf-connecting-ip') : null)
  if (!ip || !/^[0-9a-f.:]{2,45}$/i.test(ip)) return ''
  if (!ip.includes(':')) return ip
  // Group the rotating IPv6 privacy addresses of a /64 together.
  try {
    const host = new URL(`http://[${ip}]/`).hostname.slice(1, -1)
    const [left, right] = host.split('::')
    const head = left ? left.split(':') : []
    const tail = right ? right.split(':') : []
    return [...head, ...Array(8 - head.length - tail.length).fill('0'), ...tail]
      .slice(0, 4)
      .join(':')
  } catch {
    return ''
  }
}

type Client = { request: number; create: number; last: number }

/** The next timestamp at which the entire burst allowance has replenished. */
export function debit(readyAt: number, now: number, policy: { interval: number; burst: number }) {
  const { burst, interval } = policy
  const next = Math.max(readyAt, now) + interval
  const wait = next - now - burst * interval
  if (wait > 0) throw new LimitError(wait)
  return next
}

/** A per-isolate first line of defense. Ordinary polls never write to D1. */
export class ClientLimits {
  private salt?: string
  private buckets = new Map<string, Client>()
  private overflow: Client = { request: 0, create: 0, last: 0 }

  get size() {
    return this.buckets.size
  }

  private async key(request: Request, clientIP?: string) {
    const address = source(request, clientIP)
    if (!address) return 'shared'
    // No address or cross-isolate identifier survives in memory or storage.
    this.salt ??= crypto.randomUUID()
    const data = new TextEncoder().encode(this.salt + ':' + address)
    const digest = await crypto.subtle.digest('SHA-256', data)
    return String.fromCharCode(...new Uint8Array(digest))
  }

  async take(request: Request, kind: 'request' | 'create', clientIP?: string) {
    const key = await this.key(request, clientIP)
    const now = Date.now()
    // Delete from the oldest end only. Expiry is lazy and work per request
    // is bounded even after the whole isolate has been idle.
    for (let i = 0; i < 16; i++) {
      const oldest = this.buckets.entries().next().value
      if (!oldest || oldest[1].last > now - limits.idle) break
      this.buckets.delete(oldest[0])
    }
    let client = this.buckets.get(key)
    if (!client) {
      // Never evict active limits or admit unbounded keys on overflow.
      client =
        this.buckets.size >= limits.clients ? this.overflow : { request: 0, create: 0, last: 0 }
    }
    if (client !== this.overflow) {
      this.buckets.delete(key)
      this.buckets.set(key, client)
    }
    client.last = now
    // No await between checking and spending: simultaneous requests on one
    // isolate always observe the previous debit.
    client[kind] = debit(client[kind], now, limits[kind])
  }
}

/** Shared across isolates. The one conditional UPSERT is the entire debit.
 * ready_at is when all credits will have replenished. Never reserve for an
 * unverified room, illegal action, observer, ordinary read or repeated join. */
export async function reserve(db: Database, now: number, seat?: { id: string; side: Color }) {
  const key = seat ? seat.id + ':' + seat.side : 'create'
  const { burst, interval } = seat ? limits.write : limits.globalCreate
  const result = await db
    .prepare(
      `INSERT INTO room_limits (bucket, ready_at) VALUES (?, ?)
       ON CONFLICT(bucket) DO UPDATE SET ready_at = max(ready_at, ?) + ?
       WHERE ready_at <= ?`,
    )
    .bind(key, now + interval, now, interval, now + (burst - 1) * interval)
    .run()
  if (result.meta.changes !== 1) throw new LimitError(interval)
}
