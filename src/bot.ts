import { applyLegal, capturedPiece, colorOf, inCheck, legalMoves, outcome } from './engine.ts'
import type { BoardSize, Move, Piece, Position } from './engine.ts'

export type Level = 'easy' | 'medium' | 'hard'

// Fixed work, not elapsed time, keeps games reproducible across devices.
const limits = {
  easy: { nodes: 600, depth: 2, extension: 0 },
  medium: { nodes: 5_000, depth: 4, extension: 2 },
  hard: { nodes: 40_000, depth: 8, extension: 4 },
}
const mate = 100_000
const value: Record<Piece, number> = {
  K: 0,
  Q: 860,
  R: 490,
  B: 315,
  N: 305,
  P: 100,
  k: 0,
  q: 860,
  r: 490,
  b: 315,
  n: 305,
  p: 100,
}

function boardTables(size: BoardSize) {
  const length = size * size
  const middle = (size - 1) / 2
  const centre = Array.from(
    { length },
    (_, i) => size - 1 - Math.abs((i % size) - middle) - Math.abs(Math.floor(i / size) - middle),
  )
  // Estimate activity from each slider's first step and each knight's landings.
  const exits = Array.from({ length }, (_, i) => {
    const up = i - size
    const down = i + size
    const onBoard = (j: number) => j >= 0 && j < length && Math.abs((i % size) - (j % size)) <= 1
    const rook = [up, down, i - 1, i + 1].filter(onBoard)
    const bishop = [up - 1, up + 1, down - 1, down + 1].filter(onBoard)
    const queen = rook.concat(bishop)
    const knight = centre.flatMap((_, j) => {
      const dx = Math.abs((j % size) - (i % size))
      const dy = Math.abs(Math.floor(j / size) - Math.floor(i / size))
      return dx * dy === 2 ? [j] : []
    })
    return { R: rook, r: rook, B: bishop, b: bishop, Q: queen, q: queen, N: knight, n: knight }
  })
  return { centre, exits }
}

const tables = { 6: boardTables(6), 7: boardTables(7), 8: boardTables(8) }
// Same bonus for the last three ranks before promotion on every board.
const pawnProgress = {
  6: [0, 0, 9, 26, 80],
  7: [0, 0, 4, 9, 26, 80],
  8: [0, 0, 3, 5, 9, 26, 80],
}

/** Heuristic values in hundredths of a pawn, relative to the side to move. */
function evaluate(p: Position, check: boolean): number {
  const { size } = p
  const { centre, exits } = tables[size]
  let score = 0
  let whitePower = 0
  let blackPower = 0
  let whiteSlider = false
  let blackSlider = false
  for (let i = 0; i < p.board.length; i++) {
    const piece = p.board[i]
    if (!piece) continue
    const white = colorOf(piece) === 'w'
    const row = Math.floor(i / size)
    const advance = white ? size - 1 - row : row
    let points = value[piece]
    if (piece === 'P' || piece === 'p') {
      points += pawnProgress[size][advance]! + 3 * centre[i]!
      if (p.board[i + (white ? -size : size)] === null) points += advance * 3
    } else if (piece !== 'K' && piece !== 'k') {
      if (white) whitePower += points
      else blackPower += points
      if (piece === 'N' || piece === 'n') points += 6 * centre[i]!
      else if (white) whiteSlider = true
      else blackSlider = true
      for (const j of exits[i]![piece]) {
        const at = p.board[j]
        if (!at || colorOf(at) !== colorOf(piece)) points += 4
      }
      if (piece === 'B' || piece === 'b') points += 4 * centre[i]!
      if (piece === 'R' || piece === 'r') points += advance * 3
    }
    score += white ? points : -points
  }
  // Save the single leap for a tactic. A right with no eligible pieces
  // remaining has no immediate value.
  if (p.variant === 'once') {
    if (whiteSlider && p.rights.w) score += 45
    if (blackSlider && p.rights.b) score -= 45
  }
  const wk = p.board.indexOf('K')
  const bk = p.board.indexOf('k')
  if (whitePower + blackPower < 1_400) {
    score += 10 * (centre[wk]! - centre[bk]!)
    // The stronger side wants the kings close together to force mate.
    const distance =
      Math.abs((wk % size) - (bk % size)) + Math.abs(Math.floor(wk / size) - Math.floor(bk / size))
    score -= 4 * Math.sign(whitePower - blackPower) * distance
  } else {
    if (p.board[wk - size] === 'P') score += 15
    if (p.board[bk + size] === 'p') score -= 15
  }
  return (p.turn === 'w' ? score : -score) - (check ? 25 : 0)
}

function priority(p: Position, m: Move, preferred?: Move): number {
  if (
    preferred &&
    preferred.from === m.from &&
    preferred.to === m.to &&
    preferred.promotion === m.promotion
  )
    return mate
  if (m.castle) return 30
  const victim = capturedPiece(p, m)
  return (
    (m.promotion ? 10_000 + value[m.promotion] : 0) +
    (victim ? 10 * value[victim] - value[p.board[m.from]!] : 0) +
    tables[p.size].centre[m.to]!
  )
}

/** Iterative deepening negamax with alpha-beta pruning. Returns null after game over. */
export function chooseMove(root: Position, level: Level): Move | null {
  const limit = limits[level]
  let remaining = limit.nodes
  let extension = 0
  const exhausted = Symbol('node budget')
  // Cache only move ordering. Draw scores also depend on the path to a position.
  const preferred = new Map<string, Move>()
  let choice: Move | null = null

  function search(p: Position, depth: number, ply: number, alpha: number, beta: number): number {
    if (--remaining < 0) throw exhausted
    // At the search boundary we only evaluate the position. Let outcome
    // stop on its first legal reply instead of generating every unused move.
    const moves = depth <= -extension ? undefined : legalMoves(p)
    const result = outcome(p, moves)
    if (result) return result === 'mate' ? ply - mate : 0

    const check = inCheck(p)
    const quietSearch = depth <= 0 && !check
    if (!moves) return evaluate(p, check)
    let best = quietSearch ? evaluate(p, false) : -Infinity
    if (best >= beta) return best
    alpha = Math.max(alpha, best)

    const key = p.history.at(-1) ?? ''
    const hint = preferred.get(key)
    const ordered = moves
      .filter((m) => !quietSearch || capturedPiece(p, m) || m.promotion || m.jump)
      .map((m) => ({ m, rank: priority(p, m, hint) }))
      .sort((a, b) => b.rank - a.rank)

    let bestMove: Move | undefined
    for (const { m } of ordered) {
      const next = applyLegal(p, m)
      // Extend captures, promotions and checking leaps. While in check every
      // evasion matters, including a non-capturing jump into the line of fire.
      if (quietSearch && m.jump && !capturedPiece(p, m) && !inCheck(next)) continue
      const score = -search(next, depth - 1, ply + 1, -beta, -alpha)
      if (score > best) {
        best = score
        bestMove = m
      }
      alpha = Math.max(alpha, best)
      if (alpha >= beta || best === mate - ply - 1) break
    }
    if (bestMove && depth > 0) {
      preferred.set(key, bestMove)
      if (ply === 0) choice = bestMove
    }
    return best
  }

  try {
    for (let d = 1; d <= limit.depth; d++) {
      // Always finish a one-ply scan for immediate mates before extending.
      extension = d === 1 ? 0 : limit.extension
      const score = search(root, d, 0, -Infinity, Infinity)
      if (!choice || Math.abs(score) > mate - 100) break
    }
  } catch (err) {
    if (err !== exhausted) throw err
    // The root choice changes only after an iteration completes.
  }
  return choice
}
