/**
 * Run a reproducible game, then paste the printed code into Settings → Open a replay.
 * Replace either player with another function that implements Bot.
 */
import { chooseMove, type Level } from '../src/bot.ts'
import {
  initial,
  notation,
  outcome,
  play,
  type Position,
  type Move,
  type Variant,
} from '../src/engine.ts'
import { encodeReplay } from '../src/replay.ts'

type Bot = (p: Position) => Move | null

function player(level: string): Bot {
  if (!['easy', 'medium', 'hard'].includes(level)) throw Error('Use easy, medium or hard')
  return (p) => chooseMove(p, level as Level)
}

const [white = 'easy', black = 'medium', variant = 'once', sizeArg = '6'] = process.argv.slice(2)
if (!['once', 'pawn', 'plain'].includes(variant)) throw Error('Use once, pawn or plain')
const size = ([6, 7, 8] as const).find((n) => String(n) === sizeArg)
if (!size) throw Error('Use a board size of 6, 7 or 8')
const players = { w: player(white), b: player(black) }
let p = initial(variant as Variant, false, size)
const moves: Move[] = []
const labels: string[] = []
let result = outcome(p)
while (!result && moves.length < 256) {
  const m = players[p.turn](structuredClone(p))
  if (!m) throw Error('No move returned in an active game')
  const next = play(p, m)
  moves.push(m)
  labels.push(notation(p, m))
  p = next
  result = outcome(p)
}
const winner = result === 'mate' ? (p.turn === 'w' ? 'black' : 'white') : null
console.log(
  JSON.stringify(
    {
      variant,
      size,
      white,
      black,
      result: result ?? 'unfinished',
      winner,
      plies: moves.length,
      jumps: moves.filter((m) => m.jump).length,
      replay: encodeReplay(p.variant, moves, false, size),
      moves: labels,
    },
    null,
    2,
  ),
)
