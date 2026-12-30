import {
  applyLegal,
  colorOf,
  initial,
  legalMoves,
  outcome,
  type Color,
  type Move,
  type Position,
  type Setup,
} from '../src/engine.ts'
import {
  RoomError,
  type Action,
  type Clock,
  type GameOptions,
  type LiveView,
} from '../src/protocol.ts'
import { encodeReplay } from '../src/replay.ts'
import { clockSettings, isClock } from '../src/clock.ts'

/** Server-only snapshot. The transport supplies hashed seat tokens and server time. */
export type Match = Omit<LiveView, 'side' | 'hash' | 'turn'> & {
  players: Record<Color, string | null>
  position: Position
  moves: Move[]
}

const maxPlies = 1024 // The replay format caps the length of a single round.

// JSON at the boundary is untyped. Reject extra fields and inherited keys
// rather than forwarding client-supplied game state to storage.
export function fields(value: unknown, ...names: string[]): value is Record<string, unknown> {
  return (
    !!value &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    Object.keys(value).length === names.length &&
    names.every((name) => Object.hasOwn(value, name))
  )
}

export function validOptions(value: unknown): value is GameOptions {
  const validSetup = fields(value, 'size', 'variant', 'color', 'clock') ||
    (fields(value, 'size', 'variant', 'color', 'clock', 'setup') &&
      (value.setup === 'standard' || (value.setup === '960' && value.size === 8)))
  return (
    validSetup &&
    typeof value.size === 'number' &&
    [6, 7, 8].includes(value.size) &&
    typeof value.variant === 'string' &&
    ['once', 'pawn', 'plain'].includes(value.variant) &&
    typeof value.color === 'string' &&
    ['w', 'b', 'random'].includes(value.color) &&
    isClock(value.clock)
  )
}

function isSquare(value: unknown) {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value < 64
}

export function validAction(value: unknown): value is Action {
  if (fields(value, 'type')) {
    return (
      typeof value.type === 'string' &&
      ['draw', 'decline', 'resign', 'rematch', 'cancel'].includes(value.type)
    )
  }
  if (!fields(value, 'type', 'move') || value.type !== 'move') return false
  const m = value.move
  const shape =
    fields(m, 'from', 'to', 'jump') ||
    (fields(m, 'from', 'to', 'jump', 'promotion') &&
      m.jump === false && typeof m.promotion === 'string' &&
      ['Q', 'R', 'B', 'N'].includes(m.promotion)) ||
    (fields(m, 'from', 'to', 'jump', 'castle') &&
      m.jump === false && (m.castle === 'k' || m.castle === 'q'))
  return (
    shape && isSquare(m.from) && isSquare(m.to) && m.from !== m.to && typeof m.jump === 'boolean'
  )
}

function other(side: Color): Color {
  return side === 'w' ? 'b' : 'w'
}

function checkToken(token: string) {
  if (typeof token !== 'string' || !token.trim())
    throw new RoomError('Missing player credentials.', 403)
}

function seat(m: Match, token: string): Color | null {
  if (!token || typeof token !== 'string') return null
  if (token === m.players.w) return 'w'
  if (token === m.players.b) return 'b'
  return null
}

function timestamp(now: number, minimum = 0): number {
  if (!Number.isSafeInteger(now) || now < 0) throw new RoomError('Invalid match timestamp.')
  return Math.max(minimum, now)
}

function freshTime(clock: Clock) {
  const { start } = clockSettings(clock)
  return { w: start, b: start }
}

// Sample uniformly, skipping the previous Scharnagl number on a rematch.
function chess960(previous?: number): number {
  const count = previous === undefined ? 960 : 959
  const sample = new Uint16Array(1)
  do {
    crypto.getRandomValues(sample)
  } while (sample[0] >= 65536 - (65536 % count))
  const index = sample[0] % count
  return previous !== undefined && index >= previous ? index + 1 : index
}

// Only known, phase-appropriate status values may reach either player.
// Also validate records restored from backups or older storage adapters.
function validStatus({ phase, drawOffer, rematch, result, clock, remaining, position }: Match) {
  const side = (value: unknown) => value === 'w' || value === 'b'
  if (drawOffer !== null && (phase !== 'playing' || !side(drawOffer))) return false
  if (rematch !== null && (phase !== 'finished' || !side(rematch))) return false
  if (phase !== 'finished') return result === null
  if (!fields(result, 'winner', 'reason')) return false
  const { winner, reason } = result
  switch (reason) {
    case 'timeout':
      return clock !== 'none' && remaining[position.turn] === 0 &&
        (winner === null || winner === other(position.turn))
    case 'mate':
      return winner === other(position.turn)
    case 'resign':
      return side(winner)
    case 'agreement':
    case 'stalemate':
    case 'material':
    case 'repetition':
    case 'quiet':
    case 'limit':
      return winner === null
    default:
      return false
  }
}

// Each player can have earned at most one increment per move in this round.
// A clock can reach zero only when the game has ended on time.
function validClocks({ clock, remaining, moves, phase, position, result }: Match) {
  const { start, increment } = clockSettings(clock)
  if (clock === 'none' || phase === 'waiting' || phase === 'cancelled')
    return remaining.w === start && remaining.b === start
  return (
    remaining.w <= start + Math.ceil(moves.length / 2) * increment &&
    remaining.b <= start + Math.floor(moves.length / 2) * increment &&
    remaining[other(position.turn)] > 0 &&
    (remaining[position.turn] > 0 || result?.reason === 'timeout')
  )
}

/** Fail closed on inconsistent storage. Never mistake a damaged record for
 * a vacant seat or commit a new turn over its only recoverable copy. */
export function restoreMatch(match: Match): Match {
  const { position, moves, size, variant, players, phase, host, clock, remaining } = match
  const paired = phase === 'playing' || phase === 'finished'
  if (!fields(players, 'w', 'b')) throw new Error('Inconsistent stored game')
  const guest = players[other(host)]
  const layout = match.setup
  if (
    !validOptions({ size, variant, color: host, clock }) ||
    (host !== 'w' && host !== 'b') ||
    (!paired && phase !== 'waiting' && phase !== 'cancelled') ||
    typeof players[host] !== 'string' ||
    !players[host] ||
    (paired ? typeof guest !== 'string' || !guest || players[host] === guest : guest !== null) ||
    !Number.isSafeInteger(match.rev) ||
    match.rev < 1 ||
    !Number.isSafeInteger(match.round) ||
    match.round < 1 ||
    !fields(remaining, 'w', 'b') ||
    ![match.asOf, remaining.w, remaining.b].every((n) => Number.isSafeInteger(n) && n >= 0) ||
    !Array.isArray(moves) ||
    moves.length > maxPlies ||
    (!paired && moves.length !== 0) ||
    position.size !== size ||
    position.variant !== variant ||
    position.setup !== layout ||
    (layout !== undefined && layout !== 'old' && layout !== 'standard' &&
      (size !== 8 || !Number.isInteger(layout) || layout < 0 || layout >= 960)) ||
    position.turn !== (moves.length % 2 ? 'b' : 'w') ||
    !Array.isArray(position.board) ||
    position.board.length !== size * size ||
    !Array.isArray(position.history) ||
    position.history.length !== moves.length + 1 ||
    !validStatus(match) ||
    !validClocks(match)
  )
    throw new Error('Inconsistent stored game')
  if (match.setup !== undefined) return match
  // Keep the original rules, board and repetition history of pre-setup games.
  const setup = 'old'
  const { castling } = initial(match.variant, false, match.size, setup)
  return { ...match, setup, position: { ...match.position, setup, castling } }
}

// Time is charged only to the player on move. Reading never advances the
// revision. A persisted update settles elapsed time against the old turn.
function sample(m: Match, now: number) {
  const asOf = timestamp(now, m.asOf)
  const remaining = { ...m.remaining }
  if (m.phase === 'playing' && m.clock !== 'none') {
    const { turn } = m.position
    remaining[turn] = Math.max(0, remaining[turn] - (asOf - m.asOf))
  }
  return { remaining, asOf }
}

function update(m: Match, now: number, changes: Partial<Match>): Match {
  return { ...m, ...sample(m, now), ...changes, rev: m.rev + 1 }
}

export function createMatch(id: string, token: string, options: GameOptions, now: number): Match {
  checkToken(token)
  if (typeof id !== 'string' || !id.trim()) throw new RoomError('Missing room ID.')
  if (!validOptions(options))
    throw new RoomError('Choose a valid board, variant, colour and clock.')

  const { size, variant, clock, color } = options
  const setup: Setup = options.setup === '960' ? chess960() : 'standard'
  const host =
    color === 'random' ? (crypto.getRandomValues(new Uint8Array(1))[0] < 128 ? 'w' : 'b') : color
  return {
    id,
    rev: 1,
    round: 1,
    phase: 'waiting',
    size,
    variant,
    setup,
    clock,
    host,
    players: { w: host === 'w' ? token : null, b: host === 'b' ? token : null },
    position: initial(variant, false, size, setup),
    moves: [],
    remaining: freshTime(clock),
    asOf: timestamp(now),
    result: null,
    drawOffer: null,
    rematch: null,
  }
}

export function joinMatch(m: Match, token: string, now: number): Match {
  checkToken(token)
  if (m.phase === 'cancelled') throw new RoomError('This invitation was cancelled.', 410)
  if (seat(m, token)) return tick(m, now)
  if (m.phase !== 'waiting') throw new RoomError('Both seats are taken.', 409)
  return update(m, now, {
    players: { ...m.players, [other(m.host)]: token },
    phase: 'playing',
  })
}

/** Only flag fall writes a new snapshot. Call before handling any request. */
export function tick(m: Match, now: number): Match {
  if (m.phase !== 'playing' || m.clock === 'none') return m
  const turn = m.position.turn
  if (timestamp(now, m.asOf) - m.asOf < m.remaining[turn]) return m
  // A bare king can never checkmate, even with help from the flagging side.
  const hasPiece = m.position.board.some(
    (piece) => piece && colorOf(piece) !== turn && piece.toUpperCase() !== 'K',
  )
  return update(m, now, {
    phase: 'finished',
    result: { winner: hasPiece ? other(turn) : null, reason: 'timeout' },
    drawOffer: null,
  })
}

function move(m: Match, side: Color, input: Move, now: number): Match {
  if (m.position.turn !== side) throw new RoomError('Wait for your turn.', 409)
  // Accept only the move generated on this server. Client-provided properties
  // never enter the replay, the clock calculation, or the next position.
  const chosen = legalMoves(m.position).find(
    (legal) =>
      legal.from === input.from &&
      legal.to === input.to &&
      legal.jump === input.jump &&
      legal.castle === input.castle &&
      legal.promotion === input.promotion,
  )
  if (!chosen) throw new RoomError('That move is illegal.')
  const position = applyLegal(m.position, chosen)
  const moves = [...m.moves, chosen]
  const reason = outcome(position) ?? (moves.length >= maxPlies ? 'limit' : null)
  const { remaining, asOf } = sample(m, now)
  remaining[side] += clockSettings(m.clock).increment
  return {
    ...m,
    rev: m.rev + 1,
    position,
    moves,
    remaining,
    asOf,
    phase: reason ? 'finished' : 'playing',
    result: reason ? { winner: reason === 'mate' ? side : null, reason } : null,
    drawOffer: !reason && m.drawOffer === side ? side : null,
  }
}

function rematch(m: Match, side: Color, now: number): Match {
  if (m.phase !== 'finished') throw new RoomError('Finish the current game first.', 409)
  if (m.rematch === side) throw new RoomError('Waiting for your opponent to accept.', 409)
  if (!m.rematch) return update(m, now, { rematch: side })
  const setup = typeof m.setup === 'number' ? chess960(m.setup) : m.setup
  return update(m, now, {
    round: m.round + 1,
    phase: 'playing',
    host: other(m.host),
    players: { w: m.players.b, b: m.players.w },
    setup,
    position: initial(m.variant, false, m.size, setup),
    moves: [],
    remaining: freshTime(m.clock),
    result: null,
    drawOffer: null,
    rematch: null,
  })
}

export function act(m: Match, token: string, rev: number, action: Action, now: number): Match {
  const side = seat(m, token)
  if (!side) throw new RoomError('You do not have a seat in this game.', 403)
  if (!Number.isSafeInteger(rev) || rev < 1) throw new RoomError('Invalid game revision.')
  if (rev !== m.rev) throw new RoomError('The game changed. Refresh and try again.', 409)
  if (!validAction(action)) {
    throw new RoomError('Invalid game action.')
  }
  const current = tick(m, now)
  if (current !== m) return current // A late action can never beat an expired clock.
  if (action.type === 'cancel') {
    if (m.phase !== 'waiting' || side !== m.host) {
      throw new RoomError('Only a pending invitation can be cancelled.', 409)
    }
    return update(m, now, { phase: 'cancelled' })
  }
  if (action.type === 'rematch') return rematch(m, side, now)
  if (m.phase !== 'playing') throw new RoomError('The game is not in progress.', 409)
  switch (action.type) {
    case 'move':
      return move(m, side, action.move, now)
    case 'resign':
      return update(m, now, {
        phase: 'finished',
        result: { winner: other(side), reason: 'resign' },
        drawOffer: null,
      })
    case 'draw':
      if (m.drawOffer === side) throw new RoomError('You already offered a draw.', 409)
      if (!m.drawOffer) return update(m, now, { drawOffer: side })
      return update(m, now, {
        phase: 'finished',
        result: { winner: null, reason: 'agreement' },
        drawOffer: null,
      })
    case 'decline':
      if (m.drawOffer !== other(side))
        throw new RoomError('There is no draw offer to decline.', 409)
      return update(m, now, { drawOffer: null })
    default:
      throw new RoomError('Unknown game action.')
  }
}

/** Explicit allowlist. Never expose seat credentials, even to a participant. */
export function view(m: Match, token: string, now: number): LiveView {
  const current = tick(m, now)
  const side = seat(current, token)
  const { id, phase, size, variant, host, clock, setup } = current
  const { remaining, asOf } = sample(current, now)
  return {
    id,
    phase,
    size,
    setup,
    variant,
    host,
    clock,
    side,
    asOf,
    rev: side ? current.rev : 0,
    round: side ? current.round : 1,
    hash: side ? encodeReplay(variant, current.moves, false, size, setup) : '',
    remaining: side ? remaining : freshTime(clock),
    turn: side ? current.position.turn : 'w',
    result: side && current.result
      ? { winner: current.result.winner, reason: current.result.reason }
      : null,
    drawOffer: side ? current.drawOffer : null,
    rematch: side ? current.rematch : null,
  }
}
