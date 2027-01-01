import { capturedPiece, colorOf, type Color, type Piece, type Position } from './engine.ts'
import type { Session } from './session.ts'

// The display uses conventional piece values. Special powers do not count.
// Count remaining pieces so promoting a pawn changes the balance immediately.
const value: Record<Uppercase<Piece>, number> = { P: 1, N: 3, B: 3, R: 5, Q: 9, K: 0 }

export function materialLead(p: Position, side: Color): number {
  let balance = 0
  for (const piece of p.board) {
    if (!piece) continue
    const points = value[piece.toUpperCase() as Uppercase<Piece>]
    balance += colorOf(piece) === side ? points : -points
  }
  return Math.max(0, balance)
}

const order = 'PNBRQ'
export function capturedBy(s: Pick<Session, 'positions' | 'moves'>, side: Color, ply: number): Piece[] {
  const taken: Piece[] = []
  for (let i = 0; i < ply; i++) {
    const before = s.positions[i]
    if (before.turn !== side) continue
    const piece = capturedPiece(before, s.moves[i])
    if (piece) taken.push(piece)
  }
  return taken.sort((a, b) => order.indexOf(a.toUpperCase()) - order.indexOf(b.toUpperCase()))
}
