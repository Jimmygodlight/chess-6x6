import {
  applyLegal,
  initial,
  legalMoves,
  notation,
  outcome,
  square,
  type Setup,
  type BoardSize,
  type Color,
  type Move,
  type Position,
  type Variant,
} from './engine.ts'
import type { Level } from './bot.ts'
import { decodeReplay, encodeReplay } from './replay.ts'

export type Options = { opponent: 'bot' | 'local'; human: Color; level: Level }
export type Session = Options & {
  positions: Position[]
  moves: Move[]
  labels: string[]
  resigned?: Color
}
export const defaults: Options = { opponent: 'bot', human: 'w', level: 'medium' }
export const names = { once: 'Knight Shift', pawn: 'Take My Pawn', plain: 'Plain Six' }
export const colors = { w: 'White', b: 'Black' }
export const levels = { easy: 'Easy', medium: 'Medium', hard: 'Hard' }
export const themes = ['grove', 'violet', 'sage', 'clay'] as const
export function isTheme(value: unknown): value is (typeof themes)[number] {
  return themes.some((theme) => theme === value)
}

export function append(s: Session, m: Move) {
  const position = s.positions.at(-1)!
  // Callers supply a legal move. Finish both calculations before extending
  // any array so a failed annotation cannot leave a partial history.
  const next = applyLegal(position, m)
  const label = notation(position, m, next)
  s.moves.push(m)
  s.labels.push(label)
  s.positions.push(next)
}

export function session(
  variant: Variant,
  options: Options,
  moves: Move[] = [],
  legacy = false,
  size: BoardSize = 6,
  setup: Setup = legacy ? 'old' : 'standard',
): Session {
  const { opponent, human, level } = options
  const s: Session = {
    positions: [initial(variant, legacy, size, setup)],
    moves: [],
    labels: [],
    opponent,
    human,
    level,
  }
  for (const move of moves) append(s, move)
  return s
}

/** Share only the chosen game fragment, without query parameters, user info or a local file path. */
export function shareLink(page: Pick<Location, 'protocol' | 'origin' | 'pathname'>, hash: string) {
  return page.protocol === 'https:' || page.protocol === 'http:'
    ? page.origin + page.pathname + hash
    : hash
}

// Local play never reads or writes the room credential namespace. Keep only
// the fields used by each setting, even when loading an older browser save.
function localData(key: string, value: unknown) {
  if (/^solved-\d+$/.test(key)) return typeof value === 'boolean' ? value : null
  if (key !== 'game' && key !== 'view') return null
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const record = value as Record<string, unknown>
  const fields =
    key === 'game'
      ? ['opponent', 'human', 'level', 'hash', 'resigned']
      : ['theme', 'compact', 'coords', 'hints', 'motion', 'sound']
  const selected: Record<string, string | boolean> = {}
  for (const name of fields) {
    if (!Object.hasOwn(record, name)) continue
    const field = record[name]
    if (key === 'game') {
      if (typeof field === 'string') selected[name] = field
    } else if (name === 'theme') {
      if (isTheme(field)) selected[name] = field
    } else if (typeof field === 'boolean') selected[name] = field
  }
  return Object.keys(selected).length ? selected : null
}

// The largest 1,024-ply replay uses at most 2,073 characters before JSON metadata.
const maxSave = 8192

/** Return false on denied or unavailable storage. Play can continue in memory. */
export function store(key: string, data: unknown): boolean {
  try {
    const selected = localData(key, data)
    if (selected === null) return false
    const raw = JSON.stringify(selected)
    if (raw.length > maxSave) return false
    localStorage.setItem('knight-v1-' + key, raw)
    return true
  } catch {
    return false
  }
}
export function read(key: 'game' | 'view'): Record<string, string | boolean> | null
export function read(key: string): ReturnType<typeof localData>
export function read(key: string) {
  if (key !== 'game' && key !== 'view' && !/^solved-\d+$/.test(key)) return null
  try {
    const raw = localStorage.getItem('knight-v1-' + key)
    return raw && raw.length <= maxSave ? localData(key, JSON.parse(raw)) : null
  } catch {
    return null
  }
}

export function save(s: Session): boolean {
  const { opponent, human, level, resigned } = s
  const { variant, legacy, size, setup } = s.positions[0]
  try {
    const hash = encodeReplay(variant, s.moves, legacy, size, setup)
    return store('game', { opponent, human, level, resigned, hash })
  } catch (error) {
    // Local games can outgrow the replay format's online limit. Retain
    // the previous save instead of truncating or interrupting play.
    if (error instanceof RangeError) return false
    throw error
  }
}

export function restore(): Session {
  const saved = read('game')
  if (!saved) return session('once', defaults)
  const { human, opponent, level, hash } = saved
  if (
    typeof hash !== 'string' ||
    (human !== 'w' && human !== 'b') ||
    (opponent !== 'bot' && opponent !== 'local') ||
    (level !== 'easy' && level !== 'medium' && level !== 'hard')
  )
    return session('once', defaults)
  const r = decodeReplay(hash)
  if (!r) return session('once', defaults)
  const s = session(r.variant, { human, opponent, level }, r.moves, r.legacy, r.size, r.setup)
  const last = s.positions.at(-1)!
  if (last.turn === saved.resigned && !outcome(last)) s.resigned = last.turn
  return s
}

export function findMove(p: Position, coords: string): Move {
  const m = legalMoves(p).find((m) => {
    const endpoints = square(m.from, p.size) + square(m.to, p.size)
    return endpoints === coords || endpoints + (m.promotion ?? '') === coords
  })
  if (!m) throw Error('Invalid puzzle')
  return m
}

export function puzzleSession(line: string) {
  const s = session('once', defaults, [], false, 6, 'old')
  for (const coords of line.split(' ')) append(s, findMove(s.positions.at(-1)!, coords))
  s.human = s.positions.at(-1)!.turn
  return s
}
