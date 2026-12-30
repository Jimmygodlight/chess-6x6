import { RoomError, type LiveView, type RoomRequest } from './protocol.ts'
import { decodeReplay } from './replay.ts'
import { applyLegal, colorOf, initial } from './engine.ts'
import { clockSettings, isClock } from './clock.ts'

export const roomKey = /^[0-9a-f]{32}$/

function requireValid(check: unknown): asserts check {
  if (!check) throw new RoomError('Invalid response from the room service.', 502)
}

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

function integer(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
}

function choice<T extends string | number | null>(value: unknown, ...allowed: T[]): value is T {
  return allowed.some((item) => item === value)
}

// A full 1,024-ply replay with all metadata fits in under 4 KiB. Bound decoded
// bytes too, including for compressed replies without a Content-Length.
export async function readReply(response: Response): Promise<unknown> {
  const reader = response.body?.getReader()
  const limit = 8192
  if (
    !reader ||
    response.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json' ||
    Number(response.headers.get('content-length')) > limit
  ) {
    void reader?.cancel().catch(() => {})
    return null
  }
  const bytes = new Uint8Array(limit)
  let used = 0
  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    if (used + value.length > limit) {
      void reader.cancel().catch(() => {})
      return null
    }
    bytes.set(value, used)
    used += value.length
  }
  try {
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, used)))
  } catch {
    return null
  }
}

// Only an explicit server rejection can invalidate a saved seat. A proxy error
// page or an unrelated 404 must never remove a player's ability to reconnect.
// Never show free-form server errors to the user.
export function roomFailure(status: number, data: unknown): RoomError {
  const detail = record(data) ? data.error : null
  if (status === 404 && detail === 'Invitation not found or expired.')
    return new RoomError('Invitation not found or expired.', 404)
  if (status === 410 && detail === 'This invitation was cancelled.')
    return new RoomError('This invitation was cancelled.', 410)
  if (status === 403 && detail === 'You do not have a seat in this game.')
    return new RoomError('You do not have a seat in this game.', 403)
  if (status === 409)
    return new RoomError(
      detail === 'Both seats are taken.'
        ? 'Both seats are taken.'
        : 'The game changed. Refresh and try again.',
      409,
    )
  if (status === 429) return new RoomError('Too many requests. Please try again later.', 429)
  if (status === 408) return new RoomError('The room request timed out. Check your connection.', 408)
  if (status === 400) return new RoomError('The game could not accept this action.', 400)
  return new RoomError('The room service is unavailable.', status >= 500 ? status : 502)
}

// Build a fresh object for the UI. No unrecognized fields, arbitrary strings
// or private data may enter visible labels, share links or stored game state.
export function roomView(data: unknown, request: RoomRequest, previous?: LiveView): LiveView {
  requireValid(record(data))
  const {
    id,
    phase,
    size,
    variant,
    setup,
    host,
    clock,
    side,
    asOf,
    rev,
    round,
    hash,
    remaining,
    turn,
    drawOffer,
    rematch,
  } = data
  requireValid(
    typeof id === 'string' &&
      roomKey.test(id) &&
      id !== request.token &&
      (request.type === 'create' || id === request.id) &&
      choice(phase, 'waiting', 'playing', 'finished', 'cancelled') &&
      choice(size, 6, 7, 8) &&
      (choice(setup, 'standard', 'old') || (size === 8 && integer(setup) && setup < 960)) &&
      choice(variant, 'once', 'plain', 'pawn') &&
      choice(host, 'w', 'b') &&
      isClock(clock) &&
      (!previous || (clock === previous.clock && size === previous.size && variant === previous.variant)) &&
      choice(side, 'w', 'b', null) &&
      choice(turn, 'w', 'b') &&
      integer(asOf) &&
      integer(rev) &&
      integer(round) &&
      round > 0 &&
      typeof hash === 'string' &&
      !hash.includes(request.token) &&
      record(remaining) &&
      integer(remaining.w) &&
      integer(remaining.b) &&
      choice(drawOffer, 'w', 'b', null) &&
      choice(rematch, 'w', 'b', null),
  )
  // Keep the invitation the player reviewed. A public view of a full game
  // hides the round number, so it may already reflect a later rematch.
  if (previous?.phase === 'waiting' && (phase === 'waiting' || (side && round === 1)))
    requireValid(host === previous.host && setup === previous.setup)
  if (request.type === 'create') {
    const options = request.options
    requireValid(
      phase === 'waiting' &&
        host === side &&
        options.size === size &&
        (options.setup === '960' ? typeof setup === 'number' : setup === 'standard') &&
        options.variant === variant &&
        options.clock === clock &&
        (options.color === 'random' || options.color === host),
    )
  }
  let result: LiveView['result'] = null
  if (side && phase === 'finished') {
    requireValid(record(data.result))
    const { winner, reason } = data.result
    requireValid(
      choice(winner, 'w', 'b', null) &&
        choice(
          reason,
          'mate',
          'stalemate',
          'material',
          'repetition',
          'quiet',
          'timeout',
          'resign',
          'agreement',
          'limit',
        ),
    )
    result = { winner, reason }
    if (reason === 'timeout') requireValid(clock !== 'none' && remaining[turn] === 0 && winner !== turn)
    else requireValid((winner !== null) === choice(reason, 'mate', 'resign'))
  } else requireValid(data.result === null)
  // An observer sees only the initial time, even in a game in progress.
  if (!side || clock === 'none' || phase === 'waiting' || phase === 'cancelled') {
    const { start } = clockSettings(clock)
    requireValid(remaining.w === start && remaining.b === start)
  } else if (result?.reason !== 'timeout') {
    requireValid(remaining.w > 0 && remaining.b > 0)
  }
  if (!side) {
    requireValid(
      request.type === 'read' &&
        !previous?.side &&
        hash === '' &&
        rev === 0 &&
        round === 1 &&
        turn === 'w' &&
        drawOffer === null &&
        rematch === null,
    )
  } else {
    requireValid(rev > 0 && (!drawOffer || phase === 'playing') && (!rematch || phase === 'finished'))
    if (request.type === 'act') requireValid(rev > request.rev)
    // Accepted turns append to the replay. Only a rematch resets the board
    // or swaps the two seats. A poll can change time without advancing rev.
    if (previous?.side && rev >= previous.rev) {
      const rounds = round - previous.round
      const swapped = rounds % 2 === 1
      requireValid(
        rounds >= 0 &&
          rounds <= rev - previous.rev &&
          (side !== previous.side) === swapped &&
          (host !== previous.host) === swapped &&
          (setup === previous.setup ||
            (rounds > 0 && typeof setup === 'number' && typeof previous.setup === 'number')) &&
          (rounds > 0 || hash.startsWith(previous.hash)),
      )
      // A rematch offer advances rev but leaves the finished round intact.
      const unchanged = rev === previous.rev
      if (unchanged || (rounds === 0 && previous.phase === 'finished')) {
        requireValid(
          hash === previous.hash &&
            phase === previous.phase &&
            drawOffer === previous.drawOffer &&
            (unchanged
              ? rematch === previous.rematch
              : rev === previous.rev + 1 && !previous.rematch && rematch !== null) &&
            result?.reason === previous.result?.reason &&
            result?.winner === previous.result?.winner,
        )
        if (asOf >= previous.asOf || phase === 'finished') {
          const elapsed = phase === 'playing' && clock !== 'none' ? asOf - previous.asOf : 0
          requireValid(
            remaining.w === previous.remaining.w - (turn === 'w' ? elapsed : 0) &&
              remaining.b === previous.remaining.b - (turn === 'b' ? elapsed : 0),
          )
        }
      }
    }
    // A poll with an unchanged, already validated replay needs no engine work.
    const timeoutDraw = result?.reason === 'timeout' && result.winner === null
    const verifyBareKing = timeoutDraw && previous?.rev !== rev
    if (previous?.side && previous.hash === hash && !verifyBareKing) {
      requireValid(
        previous.setup === setup &&
          previous.size === size &&
          previous.variant === variant &&
          previous.turn === turn,
      )
    } else {
      const replay = decodeReplay(hash)
      requireValid(
        replay &&
          !replay.legacy &&
          replay.setup === setup &&
          replay.size === size &&
          replay.variant === variant &&
          (replay.moves.length % 2 === 0 ? 'w' : 'b') === turn,
      )
      if (verifyBareKing) {
        let position = initial(variant, false, size, setup)
        for (const move of replay.moves) position = applyLegal(position, move)
        requireValid(position.board.every(
          (piece) => !piece || colorOf(piece) === turn || piece.toUpperCase() === 'K',
        ))
      }
    }
  }
  return {
    id,
    phase,
    size,
    variant,
    setup,
    host,
    clock,
    side,
    asOf,
    rev,
    round,
    hash,
    turn,
    remaining: { w: remaining.w, b: remaining.b },
    result,
    drawOffer,
    rematch,
  }
}
