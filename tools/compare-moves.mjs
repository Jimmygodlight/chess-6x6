// Optional independent cross-check. See BENCHMARKS.md for the pinned, isolated
// chessops installation. It is never imported by the game or its deployment.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { initial, legalMoves, applyLegal, inCheck, square, outcome } from '../src/engine.ts'

if (!process.argv[2]) throw Error('Supply the test-only installation directory from BENCHMARKS.md')
const oracle = createRequire(resolve(process.argv[2], 'package.json'))
const { Chess } = oracle('chessops/chess')
const { parseFen } = oracle('chessops/fen')
const { makeUci } = oracle('chessops/util')

// Compare legal moves even beyond a Rankshift house-rule draw. Use the rook
// square for castling in both engines to remove the UCI encoding difference.
for (const startSeed of [2027, 7182, 30033]) {
  let seed = startSeed
  const pick = n => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return Math.floor(n * (seed / 4294967296))
  }
  const result = { seed: startSeed, lines: 0, positions: 0, moves: 0, castles: 0, promotions: 0, mates: 0 }
  for (let game = -40; game < 960; game++) {
    const standard = game < 0
    let p = initial('plain', false, 8, standard ? 'standard' : game)
    const rank = p.board.slice(56).join('')
    const fen = rank.toLowerCase() + '/pppppppp/8/8/8/8/PPPPPPPP/' + rank + ' w KQkq - 0 1'
    const reference = Chess.fromSetup(parseFen(fen).unwrap()).unwrap()
    const sequence = []
    for (let ply = 0; ply < (standard ? 100 : 24); ply++) {
      const expected = new Map()
      for (const [from, dests] of reference.allDests()) {
        for (const to of dests) {
          const promotes = reference.board.get(from).role === 'pawn' && (to < 8 || to >= 56)
          for (const promotion of promotes ? ['queen', 'rook', 'bishop', 'knight'] : [undefined]) {
            const move = { from, to, promotion }
            expected.set(makeUci(move), move)
          }
        }
      }
      const actual = legalMoves(p)
      const uci = move => {
        const to = move.castle ? p.castling[p.turn][move.castle] : move.to
        return square(move.from, 8) + square(to, 8) + (move.promotion?.toLowerCase() ?? '')
      }
      const replay = JSON.stringify({ startSeed, game, ply, sequence })
      assert.deepEqual(actual.map(uci).sort(), [...expected.keys()].sort(), replay)
      assert.equal(inCheck(p), reference.isCheck(), replay)
      result.positions++
      result.moves += expected.size
      if (!actual.length) {
        assert.equal(outcome(p, actual), reference.isCheckmate() ? 'mate' : 'stalemate', replay)
        if (reference.isCheckmate()) result.mates++
        break
      }
      const castle = actual.find(m => m.castle)
      const promote = actual.find(m => m.promotion)
      const selected = castle && pick(3) !== 0 ? castle : (promote ?? actual[pick(actual.length)])
      if (selected.castle) result.castles++
      if (selected.promotion) result.promotions++
      const text = uci(selected)
      sequence.push(text)
      reference.play(expected.get(text))
      p = applyLegal(p, selected)
    }
    result.lines++
  }
  console.log(JSON.stringify(result))
}
