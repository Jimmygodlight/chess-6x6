import { RoomError, type Action, type GameOptions, type LiveView, type RoomRequest } from './protocol.ts'
import { readReply, roomFailure, roomKey, roomView } from './room-view.ts'

type Connection = 'online' | 'connecting' | 'offline' | 'expired'
const recent = 'knight-v1-last-room'
const seat = (id: string) => 'knight-v1-seat-' + id
const temporary = new Map<string, string>()

// Keep the seat until this tab closes even when the browser blocks storage.
function read(key: string): string | null {
  if (temporary.has(key)) return temporary.get(key) || null
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}

function save(key: string, value: string | null) {
  try {
    if (value) localStorage.setItem(key, value)
    else localStorage.removeItem(key)
    temporary.delete(key)
  } catch {
    temporary.set(key, value ?? '')
  }
}

function secret() {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) =>
    byte.toString(16).padStart(2, '0'),
  ).join('')
}

function storedToken(id: string): string | null {
  const token = read(seat(id))
  return token && token !== id && roomKey.test(token) ? token : null
}

// The UI needs only the durability of this seat. Keep credentials private.
export function temporarySeat(id: string): boolean {
  return !!temporary.get(seat(id))
}
export function lastRoom(): string | null {
  const id = read(recent)
  return id && roomKey.test(id) && storedToken(id) ? id : null
}

function forget(id: string, token: string) {
  // A different tab may have acquired a seat after our request began.
  if (storedToken(id) !== token) return
  if (read(recent) === id) save(recent, null)
  save(seat(id), null)
}

async function post(request: RoomRequest, signal: AbortSignal, previous?: LiveView): Promise<LiveView> {
  const response = await fetch('/api/room', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    mode: 'same-origin',
    credentials: 'omit',
    // Even same-origin room requests need no referring path or query string.
    referrerPolicy: 'strict-origin',
    redirect: 'error',
    cache: 'no-store',
    body: JSON.stringify(request),
    signal,
  })
  const data = await readReply(response)
  if (!response.ok) {
    const error = roomFailure(response.status, data)
    const seconds = response.headers.get('retry-after')
    if ((error.status === 429 || error.status === 503) && seconds && /^\d{1,6}$/.test(seconds))
      throw Object.assign(error, { retryAfterMs: Math.min(300, Number(seconds)) * 1000 })
    throw error
  }
  return roomView(data, request, previous)
}

export class Online {
  private onView: (view: LiveView) => void
  private onConnection: (status: Connection) => void
  private status?: Connection
  private id = ''
  #token = ''
  private checkingJoin = false
  private view?: LiveView
  private pending?: { controller: AbortController; type: RoomRequest['type'] }
  private timer?: ReturnType<typeof setTimeout>
  private failures = 0
  private retryAt = 0

  constructor(onView: (view: LiveView) => void, onConnection: (status: Connection) => void) {
    this.onView = onView
    this.onConnection = onConnection
  }

  async create(options: GameOptions): Promise<void> {
    if (this.pending?.type === 'create') throw new RoomError('An invitation is already pending.', 409)
    this.start('')
    await this.send({ type: 'create', options, token: this.#token })
  }

  async open(id: string): Promise<void> {
    if (typeof id !== 'string' || !roomKey.test(id)) throw new RoomError('Invalid room link.')
    this.start(id)
    // Viewing an invitation never occupies the second seat.
    await this.send({ type: 'read', id, token: this.#token })
  }

  async join(): Promise<void> {
    if (!this.id) throw new RoomError('Open the room before joining.')
    // Another tab may already have joined while this invitation was open.
    await this.send({ type: 'join', id: this.id, token: this.newSeat() ?? this.#token })
  }

  async act(rev: number, action: Action): Promise<void> {
    if (!this.id) throw new RoomError('This room is no longer open.')
    await this.send({ type: 'act', id: this.id, token: this.#token, rev, action })
  }

  close() {
    clearTimeout(this.timer)
    this.pending?.controller.abort()
    this.pending = undefined
    this.status = undefined
    this.view = undefined
    this.id = this.#token = ''
    this.checkingJoin = false
    this.failures = 0
    this.retryAt = 0
    window.removeEventListener('online', this.resume)
    window.removeEventListener('storage', this.seatChanged)
    document.removeEventListener('visibilitychange', this.resume)
  }

  private start(id: string) {
    this.close()
    this.id = id
    this.#token = (id && storedToken(id)) || secret()
    window.addEventListener('online', this.resume)
    window.addEventListener('storage', this.seatChanged)
    document.addEventListener('visibilitychange', this.resume)
    this.connection('connecting')
  }

  private connection(status: Connection) {
    if (this.status === status) return
    this.status = status
    this.onConnection(status)
  }

  private resume = () => this.schedule(!document.hidden)

  // A second tab may have accepted this invitation after this tab opened.
  // Keep our key while a lost join reply could still mean we own the seat.
  private newSeat() {
    if (!this.id || this.view?.side || this.checkingJoin) return null
    const token = storedToken(this.id)
    return token !== this.#token ? token : null
  }

  private seatChanged = (event: StorageEvent) => {
    if (event.key === seat(this.id) && this.newSeat()) this.schedule(true)
  }

  private schedule(immediate = false) {
    if (!this.id || this.pending || this.view?.phase === 'cancelled') return
    clearTimeout(this.timer)
    // A full room never gains another open seat, including after a rematch.
    if (this.view?.side === null && this.view.phase !== 'waiting' && !this.newSeat() && !this.failures)
      return
    const interval = document.hidden ? 12_000 : this.view?.phase === 'finished' ? 2_500 : 1_200
    const backoff = Math.min(30_000, 1_200 * 2 ** this.failures)
    this.timer = setTimeout(
      () => {
        // Only reads retry automatically. The server may have accepted a move
        // even if its acknowledgement never reached this browser.
        this.#token = this.newSeat() ?? this.#token
        void this.send({ type: 'read', id: this.id, token: this.#token }).catch(() => {})
      },
      Math.max(this.retryAt - Date.now(), immediate ? 0 : Math.max(interval, backoff)),
    )
  }

  private async send(request: RoomRequest) {
    if (this.pending && this.pending.type !== 'read') {
      throw new RoomError('Wait for the previous action to finish.', 409)
    }
    if (request.type === 'join' && !this.view?.side && !this.checkingJoin) {
      // Persist only after accepting the request. A duplicate click must
      // never change the credentials of an in-flight claim.
      this.#token = request.token
      this.checkingJoin = true
      save(seat(request.id), request.token)
    }
    clearTimeout(this.timer)
    this.pending?.controller.abort()
    const controller = new AbortController()
    this.pending = { controller, type: request.type }
    // Also bound adapters whose response body does not honor fetch's signal.
    const interrupted = new Promise<never>((_, reject) => {
      controller.signal.addEventListener(
        'abort',
        () => reject(new RoomError('The room took too long to respond. Check your connection.', 503)),
        { once: true },
      )
    })
    this.timer = setTimeout(() => controller.abort(), 10_000)
    let view: LiveView
    try {
      view = await Promise.race([post(request, controller.signal, this.view), interrupted])
    } catch (cause) {
      if (this.pending?.controller !== controller) return
      clearTimeout(this.timer)
      this.pending = undefined
      const error =
        cause instanceof RoomError
          ? cause
          : new RoomError('Could not reach the room. Check your connection.', 503)
      if (error.status === 404 || error.status === 410 || error.status === 403) {
        if (this.id) forget(this.id, request.token)
        this.id = this.#token = ''
        this.connection('expired')
      } else if (
        request.type === 'join' &&
        !this.view?.side &&
        error.status === 409 &&
        error.message === 'Both seats are taken.'
      ) {
        forget(this.id, request.token)
        this.checkingJoin = false
        this.#token = secret()
      } else if (error.status >= 500 || error.status === 429 || error.status === 408) {
        if ('retryAfterMs' in error && typeof error.retryAfterMs === 'number')
          this.retryAt = Date.now() + error.retryAfterMs
        this.failures++
        this.connection('offline')
      }
      this.schedule(error.status === 409 && request.type !== 'read')
      throw error
    }
    // An old poll can finish after a move or even after entering another room.
    if (this.pending?.controller !== controller) return
    clearTimeout(this.timer)
    this.pending = undefined
    this.checkingJoin = false
    if (!view.side && request.type === 'read' && this.newSeat()) return this.schedule(true)
    if (
      this.view &&
      (view.rev < this.view.rev || (view.rev === this.view.rev && view.asOf < this.view.asOf))
    )
      return this.schedule()
    this.id = view.id
    if (view.phase === 'cancelled') {
      forget(view.id, request.token)
      this.id = this.#token = ''
    } else if (!view.side && view.phase !== 'waiting' && storedToken(view.id) === request.token) {
      // A full game that does not recognize this saved seat cannot use it.
      forget(view.id, request.token)
      this.#token = secret()
    } else if (view.side && !this.view?.side) {
      save(seat(view.id), this.#token)
      save(recent, view.id)
    }
    this.view = view
    this.failures = 0
    this.retryAt = 0
    this.schedule()
    this.connection('online')
    if (this.view === view) this.onView(view)
  }
}
