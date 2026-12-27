import {
  applyLegal,
  captureSquare,
  castleSquares,
  colorOf,
  legalMoves,
  outcome,
  type Color,
  type Move,
  type Position,
} from './engine.ts'

// A friendly blocker cannot be cleared by an ordinary opposing move. An
// opponent can vacate one square. En passant is handled separately below.
function possiblePath(
  p: Position,
  side: Color,
  start: number,
  end: number,
  step: number,
  rook?: number,
  king?: number,
) {
  let occupied = false
  for (let i = start; i !== end; i += step) {
    const pc = p.board[i]
    if (i === rook || i === king || !pc) continue
    if (occupied || colorOf(pc) === side) return false
    occupied = true
  }
  return true
}

// Suggestions describe a possible *next* position. In particular a friendly
// piece can be taken, a pawn can advance two squares or a line can open.
// These are never sent to the engine or the server without validation.
export function premoveOptions(p: Position, side: Color): Move[] {
  const { size, board } = p
  if (side === p.turn) return []
  const result: Move[] = []
  for (const [from, pc] of board.entries()) {
    if (!pc || colorOf(pc) !== side) continue
    const piece = pc.toUpperCase()
    const x = from % size,
      y = Math.floor(from / size)
    if (piece === 'K') {
      for (const castle of ['k', 'q'] as const) {
        const rook = p.castling[side][castle]
        if (rook === null || board[rook] !== (side === 'w' ? 'R' : 'r')) continue
        const to = typeof p.setup === 'number' ? rook : y * size + (castle === 'k' ? 6 : 2)
        const move = { from, to, jump: false, castle }
        const { kingTo, rookTo } = castleSquares({ ...p, turn: side }, move)
        const first = Math.min(from, rook, kingTo, rookTo)
        const last = Math.max(from, rook, kingTo, rookTo)
        // Both movers are allowed on either path in Chess960.
        if (possiblePath(p, side, first, last + 1, 1, rook, from)) result.push(move)
      }
    }
    for (let to = 0; to < board.length; to++) {
      if (to === from || board[to]?.toUpperCase() === 'K') continue
      const dx = Math.abs((to % size) - x),
        delta = Math.floor(to / size) - y,
        dy = Math.abs(delta)
      const knight = dx * dy === 2
      const diagonal = dx === dy,
        straight = dx === 0 || dy === 0
      let jump = false
      if (piece === 'P') {
        const step = side === 'w' ? -1 : 1
        if (delta === step && dx === 1) {
          // A diagonal capture, including a possible en passant.
        } else if (
          dx === 0 &&
          (delta === step || (!p.legacy && delta === 2 * step && y === (side === 'w' ? size - 2 : 1)))
        ) {
          if (board[to] && colorOf(board[to]!) === side) continue
          const passed = board[from + step * size]
          if (dy === 2 && passed && colorOf(passed) === side) continue
        } else continue
        if (to < size || to >= size * (size - 1)) {
          for (const promotion of ['Q', 'R', 'B', 'N'] as const)
            if (promotion !== 'N' || (size > 6 && p.setup !== 'old'))
              result.push({ from, to, jump: false, promotion })
          continue
        }
      } else if (piece === 'K') {
        if (Math.max(dx, dy) !== 1 || result.some((m) => m.from === from && m.to === to)) continue
      } else if (piece === 'N') {
        if (!knight) continue
      } else if (knight) {
        if (!(p.rights[side] || p.variant === 'pawn')) continue
        if (p.setup === 'old' && board[to] && colorOf(board[to]!) === side) continue
        jump = true
      } else {
        if (!((piece !== 'R' && diagonal) || (piece !== 'B' && straight))) continue
        const stride = Math.sign(delta) * size + Math.sign((to % size) - x)
        if (!possiblePath(p, side, from + stride, to, stride)) continue
      }
      result.push({ from, to, jump })
    }
  }
  // An en passant reply can clear *both* colors' pawns from one rank.
  // Include newly opened lines, but only after a legal en passant capture.
  if (p.enPassant != null) {
    for (const capture of legalMoves(p)) {
      if (captureSquare(p, capture) === capture.to) continue
      const next = applyLegal(p, capture)
      const replies = legalMoves(next)
      if (outcome(next, replies)) continue
      for (const reply of replies) {
        if (!result.some((m) => m.from === reply.from && m.to === reply.to && m.promotion === reply.promotion))
          result.push(reply)
      }
    }
  }
  return result
}

export function resolvePremove(p: Position, side: Color, queued: Move): Move | undefined {
  if (p.turn !== side) return
  const moves = legalMoves(p)
  if (outcome(p, moves)) return
  return moves.find(
    (m) =>
      m.from === queued.from &&
      m.to === queued.to &&
      m.jump === queued.jump &&
      m.promotion === queued.promotion &&
      m.castle === queued.castle,
  )
}
