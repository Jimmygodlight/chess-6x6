import assert from 'node:assert/strict'
import test from 'node:test'
import {
  applyLegal,
  capturedPiece,
  captureSquare,
  inCheck,
  initial,
  legalMoves,
  outcome,
  type Move,
  type Piece,
  type Position,
} from '../src/engine.ts'
import { premoveOptions, resolvePremove } from '../src/premove.ts'

// Chessprogramming Wiki, https://www.chessprogramming.org/Perft_Results
// Positions 1 and 2 are covered in engine.test.ts. These four all have White
// to move and no en passant target. The reference counts are for classic 8×8.
const references = [
  {
    id: 3,
    placement: '8/2p5/3p4/KP5r/1R3p1k/8/4P1P1/8',
    castling: '-',
    nodes: [14, 191, 2812, 43238],
    // Perft counts events on the last ply of each path, including mates in checks.
    events: [
      { captures: 1, enPassant: 0, castles: 0, promotions: 0, checks: 2, mates: 0 },
      { captures: 14, enPassant: 0, castles: 0, promotions: 0, checks: 10, mates: 0 },
      { captures: 209, enPassant: 2, castles: 0, promotions: 0, checks: 267, mates: 0 },
      { captures: 3348, enPassant: 123, castles: 0, promotions: 0, checks: 1680, mates: 17 },
    ],
  },
  {
    id: 4,
    placement: 'r3k2r/Pppp1ppp/1b3nbN/nP6/BBP1P3/q4N2/Pp1P2PP/R2Q1RK1',
    castling: 'kq',
    nodes: [6, 264, 9467],
    events: [
      { captures: 0, enPassant: 0, castles: 0, promotions: 0, checks: 0, mates: 0 },
      { captures: 87, enPassant: 0, castles: 6, promotions: 48, checks: 10, mates: 0 },
      { captures: 1021, enPassant: 4, castles: 0, promotions: 120, checks: 38, mates: 22 },
    ],
  },
  {
    id: 5,
    placement: 'rnbq1k1r/pp1Pbppp/2p5/8/2B5/8/PPP1NnPP/RNBQK2R',
    castling: 'KQ',
    nodes: [44, 1486, 62379],
  },
  {
    id: 6,
    placement: 'r4rk1/1pp1qppp/p1np1n2/2b1p1B1/2B1P1b1/P1NP1N2/1PP1QPPP/R4RK1',
    castling: '-',
    nodes: [46, 2079, 89890],
  },
]

function position({ placement, castling }: (typeof references)[number]) {
  const p = initial('plain', false, 8)
  p.board = [...placement.replaceAll('/', '')].flatMap((pc) =>
    Number(pc) ? Array<null>(Number(pc)).fill(null) : [pc as Piece],
  )
  assert.equal(p.board.length, 64)
  if (castling !== 'KQ') p.castling.w = { k: null, q: null }
  if (castling !== 'kq') p.castling.b = { k: null, q: null }
  p.history = []
  return p
}

for (const ref of references) {
  test(`classic perft position ${ref.id} through depth ${ref.nodes.length}`, () => {
    const nodes = ref.nodes.map(() => 0)
    const events = ref.events?.map(() => ({
      captures: 0, enPassant: 0, castles: 0, promotions: 0, checks: 0, mates: 0,
    }))

    function visit(p: Position, ply: number) {
      const moves = legalMoves(p)
      nodes[ply] += moves.length
      const stats = events?.[ply]
      const descend = ply + 1 < nodes.length
      if (!descend && !stats) return
      for (const m of moves) {
        const next = applyLegal(p, m)
        if (stats) {
          if (capturedPiece(p, m)) stats.captures++
          if (captureSquare(p, m) !== m.to) stats.enPassant++
          if (m.castle) stats.castles++
          if (m.promotion) stats.promotions++
          if (inCheck(next)) {
            stats.checks++
            if (outcome(next) === 'mate') stats.mates++
          }
        }
        // Do not truncate the reference move tree for local draw rules.
        if (descend) visit(next, ply + 1)
      }
    }

    visit(position(ref), 0)
    assert.deepEqual(nodes, ref.nodes)
    assert.deepEqual(events, ref.events)
  })

  test(`premoves match all eligible replies in perft position ${ref.id}`, () => {
    const p = position(ref)
    const queue = premoveOptions(p, 'b')
    for (const first of legalMoves(p)) {
      const next = applyLegal(p, first)
      const accepted = new Set<Move>()
      for (const queued of queue) {
        const reply = resolvePremove(next, 'b', queued)
        if (reply) {
          assert.deepEqual(reply, queued)
          accepted.add(reply)
        }
      }
      // Squares currently occupied by a king cannot be queued, even if
      // vacated on the next move (e.g. Kh1 in position 4 vacates g1).
      const eligible = legalMoves(next).filter((m) => p.board[m.to]?.toUpperCase() !== 'K')
      assert.deepEqual(accepted, new Set(eligible), `after ${first.from} to ${first.to}`)
    }
  })
}

test('Chess960 castling premoves after every legal first move from all 162 swap starts', () => {
  const starts = { k: 0, q: 0 }
  let replies = 0
  for (let id = 0; id < 960; id++) {
    const p = initial('plain', false, 8, id)
    // With a full back rank, the only possible castles swap f/g or d/c.
    const rank = p.board.slice(0, 8).join('')
    let expected: Move | undefined
    if (rank.slice(5, 7) === 'kr') expected = { from: 5, to: 6, jump: false, castle: 'k' }
    if (rank.slice(2, 4) === 'rk') expected = { from: 3, to: 2, jump: false, castle: 'q' }
    const castles = premoveOptions(p, 'b').filter((m) => m.castle)
    assert.deepEqual(castles, expected ? [expected] : [], `setup ${id}`)
    if (!expected?.castle) continue
    starts[expected.castle]++
    const opening = legalMoves(p)
    // 16 pawn moves, two moves per knight (one on an edge), and a swap.
    const edgeKnights = Number(rank[0] === 'n') + Number(rank[7] === 'n')
    assert.equal(opening.length, 21 - edgeKnights, `setup ${id}`)
    for (const first of opening) {
      const next = applyLegal(p, first)
      assert.deepEqual(resolvePremove(next, 'b', castles[0]), expected, `setup ${id}`)
      replies++
    }
  }
  // Fix the swapping pair. For each legal opposite-color bishop pair,
  // the other rook has to be on the far side of the king. This gives
  // 30 kingside and 24 queenside placements, each with 3 queen choices.
  assert.deepEqual(starts, { k: 90, q: 72 })
  assert.equal(replies, 3288)
})
