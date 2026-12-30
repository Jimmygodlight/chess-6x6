/* Board order starts on Black's a-file corner and ends on White's last file. */
export type BoardSize = 6 | 7 | 8
export type Color = 'w' | 'b'
export type Variant = 'once' | 'pawn' | 'plain'
/** Numbers are Scharnagl positions 0–959, only on the 8×8 board. */
export type Setup = 'old' | 'standard' | number
export type Piece = 'K' | 'Q' | 'R' | 'B' | 'N' | 'P' | 'k' | 'q' | 'r' | 'b' | 'n' | 'p'
type Wing = 'k' | 'q'
export type Move = {
  from: number
  to: number
  jump: boolean
  promotion?: 'Q' | 'R' | 'B' | 'N'
  /** Chess960 encodes a castle as king to friendly rook, including setup 518. */
  castle?: Wing
}
export type Position = {
  size: BoardSize
  setup: Setup
  board: (Piece | null)[]
  turn: Color
  variant: Variant
  rights: Record<Color, boolean>
  /** Original rook squares. A lost right stays null even if another rook arrives. */
  castling: Record<Color, Record<Wing, number | null>>
  /** Passed-over square for the immediate reply to a two-square pawn advance. */
  enPassant?: number | null
  /** Old replays used single pushes only. */
  legacy?: boolean
  halfmove: number
  /** Repetition keys in order, including the current position. */
  history: string[]
}
export type Result = 'mate' | 'stalemate' | 'material' | 'repetition' | 'quiet'

const backRanks: Record<BoardSize, string> = {
  6: 'RBQKBR',
  7: 'RBQKBNR',
  8: 'RNBQKBNR',
}
const files = 'abcdefgh'
const promotions = ['Q', 'R', 'B'] as const
const chess960Ranks: string[] = []

// Scharnagl numbering uses the light bishop, dark bishop, queen, then one
// of the ten ordered pairs of free files for the knights. R-K-R is forced.
function backRank(size: BoardSize, setup: Setup): string {
  const base = backRanks[size]
  if (!base) throw new RangeError('Unsupported board size')
  if (setup === 'old') return base.replaceAll('N', '.')
  if (setup === 'standard') return base
  if (size !== 8 || !Number.isInteger(setup) || setup < 0 || setup >= 960) {
    throw new RangeError('Invalid Chess960 position')
  }
  // Castling checks in the bot's move tree all share one starting rank.
  if (chess960Ranks[setup]) return chess960Ranks[setup]
  const rank = Array<string>(8).fill('')
  rank[2 * (setup % 4) + 1] = 'B'
  rank[2 * (Math.floor(setup / 4) % 4)] = 'B'
  const free = rank.map((_, i) => i).filter((i) => !rank[i])
  const [queen] = free.splice(Math.floor(setup / 16) % 6, 1)
  rank[queen] = 'Q'
  let pair = Math.floor(setup / 96)
  let first = 0
  while (pair >= 4 - first) {
    pair -= 4 - first
    first++
  }
  rank[free.splice(first, 1)[0]] = 'N'
  rank[free.splice(first + pair, 1)[0]] = 'N'
  for (const [i, file] of free.entries()) rank[file] = 'RKR'[i]
  chess960Ranks[setup] = rank.join('')
  return chess960Ranks[setup]
}

export function colorOf(piece: Piece): Color {
  return piece < 'a' ? 'w' : 'b'
}

function opposite(color: Color): Color {
  return color === 'w' ? 'b' : 'w'
}

export function square(i: number, size: BoardSize = 6): string {
  if (!Number.isInteger(i) || i < 0 || i >= size * size) throw new RangeError('Invalid square')
  return files.charAt(i % size) + (size - Math.floor(i / size))
}

function key(p: Position): string {
  let result = (p.legacy ? '1' : '2') + p.size + p.variant + p.turn + Number(p.rights.w) + Number(p.rights.b)
  if (p.setup !== 'old') {
    const { w, b } = p.castling
    result += ':' + [p.setup, w.k, w.q, b.k, b.q].join(',') + ':'
  }
  for (const piece of p.board) result += piece ?? '.'
  // The passed-over square changes the legal position only if a capture
  // actually exists. A pinned would-be capturer does not break repetition.
  if (p.enPassant != null && enPassantSources(p).length) result += square(p.enPassant, p.size)
  return result
}

export function initial(
  variant: Variant = 'once',
  legacy = false,
  size: BoardSize = 6,
  setup: Setup = legacy ? 'old' : 'standard',
): Position {
  const rank = backRank(size, setup)
  function castling(offset: number) {
    if (size !== 8 || setup === 'old') return { k: null, q: null }
    return { k: offset + rank.lastIndexOf('R'), q: offset + rank.indexOf('R') }
  }
  const board: Position['board'] = Array(size * size).fill(null)
  for (let file = 0; file < size; file++) {
    const piece = rank.charAt(file)
    if (piece !== '.') {
      board[file] = piece.toLowerCase() as Piece
      board[(size - 1) * size + file] = piece as Piece
    }
    board[size + file] = 'p'
    board[(size - 2) * size + file] = 'P'
  }
  const p: Position = {
    size,
    setup,
    board,
    turn: 'w',
    variant,
    legacy,
    enPassant: null,
    rights: { w: variant === 'once', b: variant === 'once' },
    castling: { w: castling(size * (size - 1)), b: castling(0) },
    halfmove: 0,
    history: [],
  }
  p.history.push(key(p))
  return p
}

// Construct each ray once, stopping at the board edge even on a corner.
const directions = [
  [-1, 0],
  [1, 0],
  [0, -1],
  [0, 1],
  [-1, -1],
  [1, -1],
  [-1, 1],
  [1, 1],
] as const
function buildGeometry(size: BoardSize) {
  return Array.from({ length: size * size }, (_, from) => {
    const x = from % size
    const y = Math.floor(from / size)
    const inside = (a: number, b: number) => a >= 0 && a < size && b >= 0 && b < size
    const rays = directions.map(([dx, dy]) => {
      const ray: number[] = []
      for (let a = x + dx, b = y + dy; inside(a, b); a += dx, b += dy) {
        ray.push(b * size + a)
      }
      return ray
    })
    const jumps: number[] = []
    for (const dx of [-2, -1, 1, 2]) {
      const height = 3 - Math.abs(dx)
      for (const dy of [-height, height]) {
        if (inside(x + dx, y + dy)) jumps.push((y + dy) * size + x + dx)
      }
    }
    return { rays, jumps }
  })
}

const geometryBySize = {
  6: buildGeometry(6),
  7: buildGeometry(7),
  8: buildGeometry(8),
}

const attackers = {
  w: { queen: 'q', rook: 'r', bishop: 'b', knight: 'n', king: 'k', pawn: 'p' },
  b: { queen: 'Q', rook: 'R', bishop: 'B', knight: 'N', king: 'K', pawn: 'P' },
} as const

// Pinned pieces still attack. Only a real knight gives knight-shaped check.
// A special jump is activated on the player's move, never a passive attack
// on a king. Its landing can still give check by normal lines of attack.
function threatened(board: Position['board'], king: number, color: Color, size: BoardSize): boolean {
  const { rays, jumps } = geometryBySize[size][king]!
  const enemy = attackers[color]
  if (size !== 6) {
    for (const at of jumps) if (board[at] === enemy.knight) return true
  }
  for (let d = 0; d < rays.length; d++) {
    const ray = rays[d]!
    for (let step = 0; step < ray.length; step++) {
      const at = ray[step]!
      const piece = board[at]
      if (!piece) continue
      // The first occupied square blocks this ray, regardless of color.
      if (piece === enemy.queen || piece === (d < 4 ? enemy.rook : enemy.bishop)) return true
      if (step === 0 && piece === enemy.king) return true
      if (step === 0 && d >= 4 && piece === enemy.pawn && (color === 'w' ? at < king : at > king)) return true
      break
    }
  }
  return false
}

export function inCheck(p: Position, color: Color = p.turn): boolean {
  return threatened(p.board, p.board.indexOf(color === 'w' ? 'K' : 'k'), color, p.size)
}

/** Different from Move.to only for en passant. Use capturedPiece to test for a capture. */
export function captureSquare(p: Position, m: Move): number {
  const { size } = p
  if (
    !p.legacy &&
    m.to === p.enPassant &&
    p.board[m.to] === null &&
    p.board[m.from] === (p.turn === 'w' ? 'P' : 'p') &&
    m.from % size !== m.to % size
  ) {
    return m.to + (p.turn === 'w' ? size : -size)
  }
  return m.to
}

export function capturedPiece(p: Position, m: Move): Piece | null {
  return m.castle ? null : p.board[captureSquare(p, m)]
}

/** Final squares and original rook for a castle on the pre-move position. */
export function castleSquares(p: Position, m: Move) {
  const rookFrom = m.castle && p.castling[p.turn][m.castle]
  if (rookFrom == null) throw new Error('Missing castling right')
  const base = p.turn === 'w' ? 56 : 0
  return {
    kingTo: base + (m.castle === 'k' ? 6 : 2),
    rookFrom,
    rookTo: base + (m.castle === 'k' ? 5 : 3),
  }
}

function addCastles(p: Position, king: number, moves: Move[]) {
  const { board, turn } = p
  const rights = p.castling[turn]
  if (rights.k == null && rights.q == null) return
  const base = turn === 'w' ? 56 : 0
  if (king !== base + backRank(8, p.setup).indexOf('K')) return
  for (const castle of ['k', 'q'] as const) {
    const rook = rights[castle]
    if (rook == null || board[rook] !== (turn === 'w' ? 'R' : 'r')) continue
    const move: Move = { from: king, to: rook, jump: false, castle }
    const { kingTo, rookTo } = castleSquares(p, move)
    // The union of both paths is one interval. Only the moving pair may
    // occupy it, including a rook on the king's target or vice versa.
    const first = Math.min(king, kingTo, rook, rookTo)
    const last = Math.max(king, kingTo, rook, rookTo)
    let blocked = false
    for (let i = first; i <= last; i++) {
      if (i !== king && i !== rook && board[i]) {
        blocked = true
        break
      }
    }
    if (blocked) continue
    const transit = board.slice()
    transit[king] = null
    if (threatened(transit, king, turn, 8)) return
    const step = Math.sign(kingTo - king)
    for (let i = king + step; i !== kingTo; i += step) {
      if (threatened(transit, i, turn, 8)) {
        blocked = true
        break
      }
    }
    if (blocked) continue
    // Even a stationary king can become exposed by moving the rook.
    transit[rook] = null
    transit[rookTo] = board[rook]
    if (threatened(transit, kingTo, turn, 8)) continue
    if (p.setup === 'standard') move.to = kingTo
    moves.push(move)
  }
}

// Shared by move generation and repetition keys. Both pawns leave their
// original rank, which can uncover an attack that neither pawn alone would.
function enPassantSources(p: Position): number[] {
  const { size, enPassant: to } = p
  const white = p.turn === 'w'
  if (p.legacy || to == null || p.board[to] !== null) return []
  if (Math.floor(to / size) !== (white ? 2 : size - 3)) return []
  const victim = to + (white ? size : -size)
  if (p.board[victim] !== (white ? 'p' : 'P')) return []
  const pawn = white ? 'P' : 'p'
  const sources: number[] = []
  for (const from of [victim - 1, victim + 1]) {
    if (p.board[from] !== pawn || Math.floor(from / size) !== Math.floor(victim / size)) continue
    const board = p.board.slice()
    board[from] = null
    board[victim] = null
    board[to] = pawn
    if (!threatened(board, board.indexOf(white ? 'K' : 'k'), p.turn, size)) sources.push(from)
  }
  return sources
}

/** All king-safe moves. Automatic draws are adjudicated separately by outcome. */
export function legalMoves(p: Position): Move[] {
  return generateMoves(p, 'all')
}

// Adjudication and SAN only need to know if any reply exists. Use the same
// generator, including en passant and castling, but stop after a mobile piece.
function hasLegalMove(p: Position): boolean {
  return generateMoves(p, 'first').length !== 0
}

/**
 * Captures, promotions and checking jumps for the bot's quiet search.
 * Use legalMoves for check evasions. An empty tactical list can still
 * leave quiet moves, so it cannot by itself establish stalemate.
 */
export function tacticalMoves(p: Position): Move[] {
  return generateMoves(p, 'tactical')
}

function generateMoves(p: Position, mode: 'all' | 'first' | 'tactical'): Move[] {
  const tactical = mode === 'tactical'
  const moves: Move[] = []
  const { turn, size } = p
  const count = size * size
  const geometry = geometryBySize[size]
  const board = p.board.slice()
  const king = board.indexOf(turn === 'w' ? 'K' : 'k')
  const canJump = p.variant !== 'plain' && p.rights[turn]
  const enemyKing = tactical && canJump ? board.indexOf(turn === 'w' ? 'k' : 'K') : -1

  // Try and undo on a private board. Promotion choice cannot affect the
  // mover's king safety because every promotion occupies the same square.
  function offer(from: number, to: number, jump = false) {
    const victim = board[to] ?? null
    if (victim === 'K' || victim === 'k') return
    const mover = board[from]!
    const promotes = (mover === 'P' && to < size) || (mover === 'p' && to >= count - size)
    if (tactical && !jump && !victim && !promotes) return
    board[from] = null
    board[to] = mover
    const safe = !threatened(board, from === king ? to : king, turn, size)
    // Check the trial board so a leap uncovering another piece counts too.
    const skip = tactical && jump && !victim && !threatened(board, enemyKing, opposite(turn), size)
    board[from] = mover
    board[to] = victim
    if (!safe || skip) return
    if (promotes) {
      for (const promotion of promotions) moves.push({ from, to, jump, promotion })
      if (size !== 6 && p.setup !== 'old') moves.push({ from, to, jump, promotion: 'N' })
    } else {
      moves.push({ from, to, jump })
    }
  }

  for (let from = 0; from < count; from++) {
    if (mode === 'first' && moves.length) return moves
    const piece = board[from]
    if (!piece || colorOf(piece) !== turn) continue
    const type = piece.toUpperCase()
    if (type === 'P') {
      const step = turn === 'w' ? -size : size
      const forward = from + step
      if (board[forward] === null) {
        offer(from, forward)
        const home = Math.floor(from / size) === (turn === 'w' ? size - 2 : 1)
        if (!p.legacy && home && board[forward + step] === null) offer(from, forward + step)
      }
      for (const dx of [-1, 1]) {
        const file = (from % size) + dx
        const victim = board[forward + dx]
        if (file >= 0 && file < size && victim && colorOf(victim) !== turn) {
          offer(from, forward + dx)
        }
      }
      continue
    }
    const { rays, jumps } = geometry[from]!
    if (type === 'N') {
      for (const to of jumps) {
        const target = board[to]
        if (!target || colorOf(target) !== turn) offer(from, to)
      }
      continue
    }
    for (let d = type === 'B' ? 4 : 0; d < (type === 'R' ? 4 : 8); d++) {
      for (const to of rays[d]!) {
        const target = board[to]
        if (target && colorOf(target) === turn) break
        offer(from, to)
        if (target || type === 'K') break
      }
    }
    if (canJump && type !== 'K') {
      for (const to of jumps) {
        const target = board[to]
        if (!target || (p.setup !== 'old' && colorOf(target) !== turn)) offer(from, to, true)
      }
    }
  }
  if (p.enPassant != null) {
    for (const from of enPassantSources(p)) moves.push({ from, to: p.enPassant, jump: false })
  }
  if (!tactical && size === 8 && p.setup !== 'old') addCastles(p, king, moves)
  return moves
}

/** Search fast path. Only pass moves returned by legalMoves for this position. */
export function applyLegal(p: Position, m: Move): Position {
  const board = p.board.slice()
  const piece = board[m.from]!
  const capturedAt = captureSquare(p, m)
  const victim = m.castle ? null : board[capturedAt]
  const pawn = piece === 'P' || piece === 'p'
  const turn = opposite(p.turn)
  board[m.from] = null
  if (m.castle) {
    const { kingTo, rookFrom, rookTo } = castleSquares(p, m)
    // Clear both origins before placing either piece, also for swaps.
    board[rookFrom] = null
    board[rookTo] = p.board[rookFrom]
    board[kingTo] = piece
  } else {
    board[capturedAt] = null
    board[m.to] = m.promotion
      ? p.turn === 'w'
        ? m.promotion
        : (m.promotion.toLowerCase() as Piece)
      : piece
  }
  const castling = { w: { ...p.castling.w }, b: { ...p.castling.b } }
  if (p.size === 8 && p.setup !== 'old') {
    const kingMoved = piece === 'K' || piece === 'k'
    for (const wing of ['k', 'q'] as const) {
      if (kingMoved || castling[p.turn][wing] === m.from) castling[p.turn][wing] = null
      if (castling[turn][wing] === capturedAt) castling[turn][wing] = null
    }
  }
  const rights = p.variant === 'once' ? { ...p.rights } : { w: false, b: false }
  if (p.variant === 'once' && m.jump) rights[p.turn] = false
  if (p.variant === 'pawn' && (victim === 'P' || victim === 'p')) rights[turn] = true
  const next: Position = {
    size: p.size,
    setup: p.setup,
    board,
    turn,
    variant: p.variant,
    legacy: p.legacy,
    enPassant: pawn && Math.abs(m.from - m.to) === 2 * p.size ? (m.from + m.to) / 2 : null,
    rights,
    castling,
    halfmove: victim || pawn ? 0 : p.halfmove + 1,
    history: p.history.slice(),
  }
  next.history.push(key(next))
  return next
}

export function outcome(p: Position, moves?: Move[]): Result | null {
  const canMove = moves ? moves.length > 0 : hasLegalMove(p)
  if (!canMove) return inCheck(p) ? 'mate' : 'stalemate'
  let material = 0
  for (const piece of p.board) {
    if (!piece || piece === 'K' || piece === 'k') continue
    material += piece === 'B' || piece === 'b' || piece === 'N' || piece === 'n' ? 1 : 2
    if (material > 1) break
  }
  if (material <= 1) return 'material'
  const current = p.history.at(-1)
  let appearances = 0
  for (const state of p.history) {
    if (state === current && ++appearances === 3) return 'repetition'
  }
  return p.halfmove >= 60 ? 'quiet' : null
}

/** Validate input from a player or replay before changing state. */
export function play(p: Position, m: Move): Position {
  const moves = legalMoves(p)
  if (outcome(p, moves)) throw new Error('The game is over')
  const legal = moves.find(
    (a) =>
      a.from === m.from &&
      a.to === m.to &&
      a.jump === m.jump &&
      a.promotion === m.promotion &&
      a.castle === m.castle,
  )
  if (!legal) throw new Error('Illegal move')
  return applyLegal(p, legal)
}

/** Short algebraic moves, with explicit origins on jumps, e.g. Rb4~c6+. */
export function notation(p: Position, m: Move, next: Position = applyLegal(p, m)): string {
  const suffix = inCheck(next) ? (hasLegalMove(next) ? '+' : '#') : ''
  if (m.castle) return (m.castle === 'k' ? 'O-O' : 'O-O-O') + suffix
  const type = p.board[m.from]!.toUpperCase()
  const { size } = p
  const origin = square(m.from, size)
  const capture = !!p.board[captureSquare(p, m)]
  let label = type
  if (m.jump) {
    label += origin + '~'
  } else if (type === 'P') {
    label = capture ? origin.charAt(0) : ''
  } else if (type !== 'K') {
    const others = legalMoves(p).filter(
      (a) => !a.jump && a.from !== m.from && a.to === m.to && p.board[a.from] === p.board[m.from],
    )
    if (others.length) {
      const sameFile = others.some((a) => a.from % size === m.from % size)
      const sameRank = others.some((a) => Math.floor(a.from / size) === Math.floor(m.from / size))
      label += !sameFile ? origin.charAt(0) : !sameRank ? origin.charAt(1) : origin
    }
  }
  label += (capture ? 'x' : '') + square(m.to, size)
  if (m.promotion) label += '=' + m.promotion
  return label + suffix
}
