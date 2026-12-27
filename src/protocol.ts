import type { BoardSize, Setup, Color, Variant, Move, Result } from './engine.ts'
import type { Clock } from './clock.ts'

export type { Clock }
export type GameOptions = {
  setup?: 'standard' | '960'
  size: BoardSize
  variant: Variant
  color: Color | 'random'
  clock: Clock
}
export type LiveView = {
  id: string
  rev: number
  side: Color | null
  phase: 'waiting' | 'playing' | 'finished' | 'cancelled'
  round: number
  size: BoardSize
  setup: Setup
  variant: Variant
  hash: string // encodeReplay() for seated players, otherwise empty string
  clock: Clock
  remaining: Record<Color, number> // ms, sampled at asOf
  turn: Color
  asOf: number // server timestamp in ms
  result: null | { winner: Color | null; reason: Result | 'timeout' | 'resign' | 'agreement' | 'limit' }
  drawOffer: Color | null
  rematch: Color | null
  host: Color
}
export type Action =
  | { type: 'move'; move: Move }
  | { type: 'draw' }
  | { type: 'decline' }
  | { type: 'resign' }
  | { type: 'rematch' }
  | { type: 'cancel' }
export type RoomRequest = { token: string } & (
  | { type: 'create'; options: GameOptions }
  | { type: 'read' | 'join'; id: string }
  | { type: 'act'; id: string; rev: number; action: Action }
)
export class RoomError extends Error {
  status: number
  constructor(message: string, status = 400) {
    super(message)
    this.status = status
  }
}
