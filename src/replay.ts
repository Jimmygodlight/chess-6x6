import {
  applyLegal,
  initial,
  legalMoves,
  outcome,
  type Setup,
  type BoardSize,
  type Move,
  type Variant,
} from './engine.ts'

const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_'
const codes: Record<Variant, string> = { once: 'o', pawn: 'p', plain: 'n' }
const variants = Object.keys(codes) as Variant[]
export const maxPlies = 1024

// Versions 1 (single pawn steps) and 2 (double steps) are always six files.
// Version 3 adds an explicit board size and uses the double-step rules.
function header(variant: Variant, legacy: boolean, size: BoardSize, setup: Setup): string {
  if (!variants.includes(variant) || typeof legacy !== 'boolean' || ![6, 7, 8].includes(size)) {
    throw new RangeError('Invalid replay options')
  }
  if (setup !== 'old') {
    if (
      legacy ||
      (setup !== 'standard' && (size !== 8 || !Number.isInteger(setup) || setup < 0 || setup >= 960))
    )
      throw new RangeError('Invalid setup')
    return `#4${codes[variant]}${size}${setup === 'standard' ? 's' : 'r' + String(setup).padStart(3, '0')}.`
  }
  if (size === 6) return `#${legacy ? 1 : 2}${codes[variant]}.`
  if (legacy) throw new RangeError('Legacy replays require a 6×6 board')
  return `#3${codes[variant]}${size}.`
}

function encodePly({ from, to, jump, promotion }: Move, size: BoardSize): string {
  // In v3 a pair of square indices identifies a legal move, including jumps.
  // Only promotions share endpoints, and every such move has a third letter.
  if (size !== 6) return alphabet.charAt(from) + alphabet.charAt(to) + (promotion ?? '')

  // The six-file formats use 36 × 36 codes for each move type. Promotions
  // replace "to" with one of 12 end-rank squares × 3 piece choices.
  const kind = promotion ? 2 : jump ? 1 : 0
  const target = promotion ? 'QRB'.indexOf(promotion) * 12 + (to < 6 ? to : to - 24) : to
  const code = (kind * 36 + from) * 36 + target
  return alphabet.charAt(code >> 6) + alphabet.charAt(code & 63)
}

/** Serialize an engine move history. The hash contains no private settings. */
export function encodeReplay(
  variant: Variant,
  moves: Move[],
  legacy = false,
  size: BoardSize = 6,
  setup: Setup = legacy ? 'old' : 'standard',
): string {
  if (moves.length > maxPlies) throw new RangeError('Replay exceeds 1024 plies')
  return header(variant, legacy, size, setup) + moves.map((move) => encodePly(move, size)).join('')
}

type Replay = { variant: Variant; moves: Move[]; legacy: boolean; size: BoardSize; setup: Setup }

/** Validate a shared hash from the initial position, including all prior rights and draws. */
export function decodeReplay(hash: string): Replay | null {
  if (typeof hash !== 'string' || hash.length > 9 + 3 * maxPlies) return null
  const legacy = hash[1] === '1'
  const variant = variants.find((v) => codes[v] === hash[2])
  const size = hash[3] === '7' ? 7 : hash[3] === '8' ? 8 : 6
  if (!variant || (legacy && size !== 6)) return null
  const setup: Setup = hash[1] !== '4' ? 'old' : hash[4] === 's' ? 'standard' : Number(hash.slice(5, 8))
  if (typeof setup === 'number' && (size !== 8 || !Number.isInteger(setup) || setup < 0 || setup >= 960))
    return null
  const prefix = header(variant, legacy, size, setup)
  if (!hash.startsWith(prefix) || /[^A-Za-z0-9_-]/.test(hash.slice(prefix.length))) return null

  const moves: Move[] = []
  let position = initial(variant, legacy, size, setup)
  let i = prefix.length
  while (i < hash.length) {
    if (moves.length === maxPlies) return null
    const legal = legalMoves(position)
    if (outcome(position, legal)) return null
    // Match only canonical legal moves. This also keeps the format independent
    // of move ordering and avoids interpreting untrusted integers as indices.
    const move = legal.find((candidate) => hash.startsWith(encodePly(candidate, size), i))
    if (!move) return null
    i += size !== 6 && move.promotion ? 3 : 2
    moves.push(move)
    position = applyLegal(position, move)
  }
  return { variant, moves, legacy, size, setup }
}
