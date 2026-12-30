import { puzzles } from '../src/puzzles.ts'
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  applyLegal,
  capturedPiece,
  captureSquare,
  castleSquares,
  colorOf,
  inCheck,
  initial,
  legalMoves,
  notation,
  outcome,
  play,
  square,
  tacticalMoves,
  type BoardSize,
  type Color,
  type Move,
  type Piece,
  type Position,
  type Setup,
  type Variant,
} from '../src/engine.ts'

function at(name: string, size: BoardSize = 6): number {
  assert.match(name, /^[a-h][1-8]$/)
  const file = 'abcdefgh'.indexOf(name.charAt(0))
  const rank = Number(name[1])
  assert.ok(file < size && rank <= size)
  return (size - rank) * size + file
}

// Short, inspectable composed positions. No claim of reachability.
function setup(
  units: string,
  turn: Color = 'w',
  variant: Variant = 'once',
  size: BoardSize = 6,
  layout: Setup = 'standard',
): Position {
  const p = initial(variant, false, size, layout)
  p.board.fill(null)
  p.turn = turn
  p.history = []
  for (const unit of units.split(' ')) {
    const i = at(unit.slice(1), size)
    assert.equal(p.board[i], null)
    p.board[i] = unit[0] as Piece
  }
  return p
}

function move(p: Position, name: string): Move {
  const result = legalMoves(p).find(
    (m) => square(m.from, p.size) + square(m.to, p.size) + (m.promotion ?? '') === name,
  )
  assert.ok(result, 'Expected a legal move ' + name)
  return result
}

function line(p: Position, text: string): Position {
  for (const name of text.split(' ')) p = play(p, move(p, name))
  return p
}

function labels(p: Position): string[] {
  return legalMoves(p)
    .map((m) => notation(p, m))
    .sort()
}

test('the flipped rank index maps a6 through f1 and the back ranks match', () => {
  const p = initial()
  assert.equal(p.size, 6)
  assert.equal(p.variant, 'once')
  assert.equal(p.turn, 'w')
  assert.equal(p.history.length, 1)
  assert.equal(p.board.map((c) => c ?? '.').join(''), 'rbqkbrpppppp............PPPPPPRBQKBR')
  assert.equal(square(0), 'a6')
  assert.equal(square(35), 'f1')
  for (let i = 0; i < 36; i++) assert.equal(at(square(i)), i)
  assert.throws(() => square(-1), RangeError)
  assert.throws(() => square(36), RangeError)
  assert.equal(colorOf('b'), 'b')
  assert.equal(colorOf('B'), 'w')
})

test('old setups preserve back-rank gaps, pawn counts, positions and repetition keys', () => {
  for (const [size, rank] of [
    [6, 'RBQKBR'],
    [7, 'RBQKB.R'],
    [8, 'R.BQKB.R'],
  ] as const) {
    const p = initial('once', false, size, 'old')
    assert.equal(p.size, size)
    assert.equal(p.board.length, size * size)
    assert.equal(
      p.board.map((piece) => piece ?? '.').join(''),
      rank.toLowerCase() + 'p'.repeat(size) + '.'.repeat((size - 4) * size) + 'P'.repeat(size) + rank,
    )
    assert.equal(p.history[0], '2' + size + 'oncew11' + p.board.map((x) => x ?? '.').join(''))
    assert.equal(initial('once', true, size).setup, 'old')
    for (let i = 0; i < size * size; i++) assert.equal(at(square(i, size), size), i)
    assert.throws(() => square(size * size, size), RangeError)
  }
  assert.equal(square(7, 8), 'h8')
  assert.equal(square(6, 7), 'g7')
  assert.equal(square(14, 8), 'g7')
})

test('old larger boards allow opening rook slides into gaps, with eight optional jumps', () => {
  for (const size of [7, 8] as const) {
    for (const variant of ['plain', 'pawn', 'once'] as const) {
      const p = initial(variant, false, size, 'old')
      const moves = legalMoves(p)
      assert.equal(moves.filter((m) => p.board[m.from] === 'P').length, 2 * size)
      assert.equal(moves.filter((m) => m.jump).length, variant === 'once' ? 8 : 0)
      const slides = moves.filter((m) => !m.jump && p.board[m.from] !== 'P')
      assert.deepEqual(slides.map((m) => notation(p, m)), size === 7 ? ['Rf1'] : ['Rb1', 'Rg1'])
      assert.ok(moves.every((m) => play(p, m).size === size))
    }
  }
  const p = setup('Ke1 Ra1 Rh1 ke8', 'w', 'once', 8, 'old')
  assert.equal(legalMoves(p).some((m) => m.castle), false)
  assert.throws(() => play(p, { from: at('e1', 8), to: at('g1', 8), jump: false }))
  assert.throws(() => play(p, { from: at('e1', 8), to: at('c1', 8), jump: false }))
})

test('larger bishops see the far corner but stop at a screen without wrapping', () => {
  for (const [size, king, end, expected] of [
    [7, 'ka7', 'g7', ['b2', 'c3', 'd4', 'e5', 'f6', 'g7']],
    [8, 'ka8', 'h8', ['b2', 'c3', 'd4', 'e5', 'f6', 'g7', 'h8']],
  ] as const) {
    const diagonal = (p: Position) => legalMoves(p)
      .filter((m) => p.board[m.from] === 'B' && !m.jump)
      .map((m) => square(m.to, size))
    const p = setup('Kc1 Ba1 Pa2 ' + king, 'w', 'plain', size)
    assert.deepEqual(diagonal(p), expected)
    assert.deepEqual(diagonal(setup('Kc1 Ba1 pd4 ' + king, 'w', 'plain', size)), ['b2', 'c3', 'd4'])
    const q = line(p, 'a1' + end)
    assert.equal(q.board[at(end, size)], 'B')
    assert.ok(inCheck(setup('Ka1 ' + king + ' b' + end, 'w', 'plain', size)))
  }
})

test('corner jumps do not wrap, and only modern games allow a jumping capture', () => {
  for (const [size, pieces, name, san, corner] of [
    [7, 'Kf1 Re6 ka7', 'e6g7', 'Re6~g7+', 'g7'],
    [8, 'Kf1 Rf7 ka8', 'f7h8', 'Rf7~h8+', 'h8'],
  ] as const) {
    const p = setup(pieces, 'w', 'once', size)
    const m = move(p, name)
    assert.ok(m.jump)
    assert.equal(notation(p, m), san)
    const q = play(p, m)
    assert.equal(q.board[at(corner, size)], 'R')
    assert.deepEqual(q.rights, { w: false, b: true })
    const withVictim = pieces + ' b' + corner
    assert.throws(() => play(setup(withVictim, 'w', 'once', size, 'old'), m))
    const modern = setup(withVictim, 'w', 'once', size)
    assert.equal(notation(modern, m), san.replace('~', '~x'))
    assert.equal(play(modern, m).board[m.to], 'R')
  }
})

test('a last-rank jump mates on larger boards unless a bishop token can interpose', () => {
  for (const [size, pieces, jump, reply] of [
    [7, 'Ke4 Rf5 Pg5 kg7 pg6 be5', 'f5e7', 'Be5~f7'],
    [8, 'Kf5 Rg6 Ph6 kh8 ph7 bf6', 'g6f8', 'Bf6~g8'],
  ] as const) {
    const p = setup(pieces, 'w', 'once', size)
    const m = move(p, jump)
    assert.deepEqual(labels(play(p, m)), [reply])
    p.rights.b = false
    assert.equal(outcome(play(p, m)), 'mate')
    assert.ok(notation(p, m).endsWith('#'))
  }
})

test('double pushes and en passant work from each home rank near the far edge', () => {
  for (const [size, prefix, name, victim, san] of [
    [7, 'f2f4 g6g4', 'f4g5', 'g4', 'fxg5'],
    [7, 'a2a3 f6f4 g2g4', 'f4g3', 'g4', 'fxg3'],
    [8, 'g2g4 a7a6 g4g5 h7h5', 'g5h6', 'h5', 'gxh6'],
    [8, 'a2a3 g7g5 b2b3 g5g4 h2h4', 'g4h3', 'h4', 'gxh3'],
  ] as const) {
    const p = line(initial('pawn', false, size), prefix)
    const m = move(p, name)
    assert.equal(p.enPassant, m.to)
    assert.equal(captureSquare(p, m), at(victim, size))
    assert.equal(notation(p, m), san)
    const q = play(p, m)
    assert.equal(q.enPassant, null)
    assert.equal(q.board[at(victim, size)], null)
    assert.equal(q.board[m.to], p.board[m.from])
    assert.equal(q.rights[q.turn], true)
  }
  const pinned = line(setup('Ka5 Pf5 rh5 ka8 pg7', 'b', 'once', 8), 'g7g5')
  assert.ok(!labels(pinned).includes('fxg6'))
})

test('white and black can underpromote on the new corner squares', () => {
  for (const [size, turn, pieces, name, san] of [
    [7, 'w', 'Ka1 Pf6 ka7 rg7', 'f6g7R', 'fxg7=R+'],
    [7, 'b', 'Ka1 pf2 Rg1 ka7', 'f2g1R', 'fxg1=R+'],
    [8, 'w', 'Ka1 Pg7 ka8 rh8', 'g7h8R', 'gxh8=R+'],
    [8, 'b', 'Ka1 pg2 Rh1 ka8', 'g2h1R', 'gxh1=R+'],
  ] as const) {
    const p = setup(pieces, turn, 'once', size)
    const m = move(p, name)
    assert.equal(notation(p, m), san)
    assert.equal(play(p, m).board[m.to], turn === 'w' ? 'R' : 'r')
    assert.deepEqual(legalMoves(p).filter((a) => a.to === m.to).map((a) => a.promotion), ['Q', 'R', 'B', 'N'])
    const knight = { ...m, promotion: 'N' as const }
    assert.equal(play(p, knight).board[m.to], turn === 'w' ? 'N' : 'n')
    assert.throws(() => play(setup(pieces, turn, 'once', size, 'old'), knight))
  }
})

test('old reversible rook slides count the starting board towards repetition on both sizes', () => {
  for (const [size, cycle] of [
    [7, 'g1f1 g7f7 f1g1 f7g7'],
    [8, 'h1g1 h8g8 g1h1 g8h8'],
  ] as const) {
    const p = initial('once', false, size, 'old')
    const q = line(p, cycle)
    assert.equal(q.history.at(-1), p.history[0])
    assert.equal(outcome(q), null)
    assert.equal(outcome(line(q, cycle)), 'repetition')
  }
})

test('opening counts include the bishop jump pin that rules out ...c4', () => {
  for (const variant of ['plain', 'pawn', 'once'] as const) {
    const p = initial(variant)
    const moves = legalMoves(p)
    const expected = ['a3', 'b3', 'c3', 'd3', 'e3', 'f3', 'a4', 'b4', 'c4', 'd4', 'e4', 'f4']
    if (variant === 'once') {
      expected.push('Ra1~b3', 'Bb1~a3', 'Bb1~c3', 'Qc1~b3', 'Qc1~d3', 'Be1~d3', 'Be1~f3', 'Rf1~e3')
    }
    assert.deepEqual(labels(p), expected.sort())
    const children = moves.map((m) => applyLegal(p, m))
    assert.ok(children.every((q) => !inCheck(q)))
    const replies = children.reduce((n, q) => n + legalMoves(q).length, 0)
    assert.equal(replies, variant === 'once' ? 382 : 136)
    const old = initial(variant, false, 6, 'old')
    const oldReplies = legalMoves(old).reduce((n, m) => n + legalMoves(applyLegal(old, m)).length, 0)
    assert.equal(oldReplies, variant === 'once' ? 374 : 136)
  }
  const replies = labels(line(initial(), 'b1a3'))
  assert.ok(!replies.includes('c4'))
  assert.ok(!replies.includes('c3'))
})

test('legalMoves, notation and both move APIs preserve all input state', () => {
  const p = initial()
  const original = structuredClone(p)
  for (const m of legalMoves(p)) {
    notation(p, m)
    const next = play(p, m)
    assert.deepEqual(next, applyLegal(p, m))
    assert.notEqual(next.board, p.board)
    assert.notEqual(next.rights, p.rights)
    assert.notEqual(next.history, p.history)
    assert.equal(next.history.length, 2)
  }
  assert.deepEqual(p, original)
})

test('play rejects malformed, mislabeled, off-board and wrong-side moves', () => {
  const p = initial()
  for (const m of [
    { from: 31, to: 18, jump: false }, // a jump needs a token declaration
    { from: 24, to: 18, jump: true },
    { from: 24, to: 18, jump: false, promotion: 'Q' as const },
    { from: 24, to: 6, jump: false }, // three squares
    { from: 6, to: 12, jump: false },
    { from: -1, to: 18, jump: false },
    { from: 35, to: 36, jump: false },
  ])
    assert.throws(() => play(p, m), /Illegal move/)
})

test('an old jump can ignore screens, but cannot land on either colour or move a pawn or king', () => {
  const p = setup('Kf1 Rc3 Bb5 Pa2 ka6 pd5', 'w', 'once', 6, 'old')
  const jumps = legalMoves(p).filter((m) => m.jump)
  const rookTargets = jumps
    .filter((m) => m.from === at('c3'))
    .map((m) => square(m.to))
    .sort()
  assert.deepEqual(rookTargets, ['a4', 'b1', 'd1', 'e2', 'e4'])
  assert.ok(jumps.every((m) => ['R', 'B'].includes(p.board[m.from]!)))
  assert.throws(() => play(p, { from: at('c3'), to: at('d5'), jump: true }))
})

test('each player spends a distinct once-only right, and jumping is a quiet move', () => {
  const p = line(initial(), 'a1b3')
  assert.equal(p.board[at('b3')], 'R')
  assert.equal(p.halfmove, 1)
  assert.deepEqual(p.rights, { w: false, b: true })
  const next = line(p, 'f6e4')
  assert.deepEqual(next.rights, { w: false, b: false })
  assert.equal(next.halfmove, 2)
  assert.ok(legalMoves(next).every((m) => !m.jump))
  assert.equal(line(next, 'a2a3').halfmove, 0)
})

test('legacy pawn mode keeps its original ten adjacent single-push openings', () => {
  const p = initial('pawn', true)
  let offers = 0
  for (const white of legalMoves(p)) {
    const q = play(p, white)
    for (const black of legalMoves(q)) {
      const r = play(q, black)
      assert.deepEqual(r.rights, { w: false, b: false })
      const takesPawn = legalMoves(r).filter((m) => r.board[m.from] === 'P' && r.board[m.to] === 'p')
      offers += takesPawn.length
      for (const capture of takesPawn) assert.equal(play(r, capture).rights.b, true)
    }
  }
  assert.equal(offers, 10)
})

test('1.d3 c4 2.dxc4 Qc6~d4+ permits only two blocks, then a fresh counter-right', () => {
  const p = line(initial('pawn'), 'd2d3 c5c4 d3c4')
  assert.deepEqual(p.rights, { w: false, b: true })
  const jump = move(p, 'c6d4')
  assert.equal(notation(p, jump), 'Qc6~d4+')
  const q = play(p, jump)
  assert.deepEqual(q.rights, { w: false, b: false })
  assert.deepEqual(labels(q), ['Bd2', 'Qd2'])
  for (const block of legalMoves(q)) {
    const after = line(play(q, block), 'd4c4')
    assert.deepEqual(after.rights, { w: true, b: false })
  }
  assert.deepEqual(line(p, 'b5c4').rights, { w: true, b: false })
  assert.deepEqual(line(p, 'a5a4').rights, { w: false, b: false })
})

test('a king capturing an unpromoted pawn grants a right, other victims do not', () => {
  const p = setup('Ka1 Rb1 kf6 Pe5', 'b', 'pawn')
  const q = line(p, 'f6e5')
  assert.equal(q.rights.w, true)
  assert.ok(legalMoves(q).some((m) => m.jump))
  assert.equal(line(setup('Ka1 Rb1 kf6 Be5', 'b', 'pawn'), 'f6e5').rights.w, false)
  assert.equal(line(initial('plain'), 'd2d3 c5c4 d3c4').rights.b, false)
})

test('a direct pawn check cannot be blocked by a quiet jump', () => {
  const p = line(setup('Kc3 Rf1 ka6 pe5 Pd4', 'b', 'pawn'), 'e5d4')
  assert.ok(inCheck(p))
  assert.ok(p.rights.w)
  assert.ok(legalMoves(p).every((m) => !m.jump))
  assert.ok(!inCheck(setup('Kd3 Rf1 ka6 pd4')))
})

test('cover puzzle: jumping after a pawn loss mates, while a normal check loses the rook', () => {
  const p = line(setup('Kb1 Rb5 Pe3 kf6 pe5 pf5 bf4', 'b', 'pawn'), 'f4e3')
  assert.deepEqual(
    labels(p).filter((s) => s.endsWith('#')),
    ['Rb5~d6#'],
  )
  const mate = line(p, 'b5d6')
  assert.equal(outcome(mate), 'mate')
  assert.deepEqual(mate.rights, { w: false, b: false })
  assert.deepEqual(labels(line(p, 'b5b6')), ['Bxb6'])
})

test('an unused black token turns mate into check with one legal interposition', () => {
  const p = setup('Kc3 Rb4 Pa4 ka6 bc4 pa5')
  const m = move(p, 'b4c6')
  assert.equal(notation(p, m), 'Rb4~c6+')
  const q = play(p, m)
  assert.deepEqual(labels(q), ['Bc4~b6'])
  assert.equal(outcome(q), null)
  assert.equal(line(q, 'c4b6 c6b6 a6b6').board[at('b6')], 'k')
  p.rights.b = false
  assert.equal(notation(p, m), 'Rb4~c6#')
  assert.equal(outcome(play(p, m)), 'mate')
})

test('pins forbid jumps out of a line but pinned units still forbid king steps', () => {
  const p = setup('Ka1 Ra2 ra6 kf6')
  const rook = legalMoves(p).filter((m) => m.from === at('a2'))
  assert.deepEqual(rook.map((m) => square(m.to)).sort(), ['a3', 'a4', 'a5', 'a6'])
  const q = setup('Kc4 Ra1 ka6 ba5')
  assert.equal(inCheck(q), false)
  assert.ok(!legalMoves(q).some((m) => m.from === at('c4') && m.to === at('b4')))
})

test('ordinary attacks exclude jumps, ignore empty pawn pushes and include adjacent kings', () => {
  const p = setup('Kc3 re4 kf6')
  assert.ok(!inCheck(p))
  const q = setup('Kc3 ke3 Ra1')
  assert.ok(!legalMoves(q).some((m) => m.from === at('c3') && square(m.to).startsWith('d')))
  assert.ok(!legalMoves(setup('Kf1 Rc1 kc6')).some((m) => m.to === at('c6')))
})

test('no castling, and a single pawn push grants no en passant right', () => {
  const p = setup('Kd1 Rf1 Pa2 ka6')
  const q = line(p, 'd1e1')
  assert.equal(q.board[at('f1')], 'R')
  assert.equal(q.board[at('d1')], null)
  const r = line(setup('Ka1 Pd4 kf6 pc5', 'b'), 'c5c4')
  assert.ok(!labels(r).includes('dxc5'))
  assert.equal(r.enPassant, null)
})

test('legacy replays retain single pushes, opening counts and no en passant', () => {
  for (const v of ['plain', 'pawn', 'once'] as const) {
    const p = initial(v, true)
    const moves = legalMoves(p)
    assert.equal(moves.length, v === 'once' ? 14 : 6)
    const replies = moves.reduce((n, m) => n + legalMoves(play(p, m)).length, 0)
    assert.equal(replies, v === 'once' ? 195 : 36)
    assert.throws(() => play(p, { from: at('d2'), to: at('d4'), jump: false }))
    const q = line(p, 'd2d3')
    assert.ok(q.legacy)
    assert.throws(() => play(q, { from: at('c5'), to: at('c3'), jump: false }))
    assert.equal(q.enPassant, null)
  }
})

test('double pushes require the home rank and two empty squares', () => {
  for (const [turn, name, units] of [
    ['w', 'a2a4', 'Ka1 Pa2 pa3 kf6'],
    ['w', 'a2a4', 'Ka1 Pa2 pa4 kf6'],
    ['w', 'b3b5', 'Ka1 Pb3 kf6'],
    ['b', 'f5f3', 'Ka1 Pf4 pf5 kf6'],
    ['b', 'f5f3', 'Ka1 Pf3 pf5 kf6'],
    ['b', 'e4e2', 'Ka1 pe4 kf6'],
  ] as const) {
    const p = setup(units, turn)
    const m = { from: at(name.slice(0, 2)), to: at(name.slice(2)), jump: false }
    assert.throws(() => play(p, m), /Illegal move/)
  }
  const q = line(initial(), 'a2a4 f5f3')
  assert.equal(q.enPassant, at('f4'))
  assert.equal(q.board[at('a4')], 'P')
  assert.equal(q.board[at('f3')], 'p')
})

test('both colours can capture en passant in all modes, with normal pawn-loss rewards', () => {
  for (const v of ['plain', 'pawn', 'once'] as const) {
    for (const [prefix, name, victim, san] of [
      ['d2d3 c5c3', 'd3c4', 'c3', 'dxc4'],
      ['a2a3 d5d4 c2c4', 'd4c3', 'c4', 'dxc3'],
    ]) {
      const p = line(initial(v), prefix)
      const m = move(p, name)
      assert.equal(p.enPassant, m.to)
      assert.equal(p.board[m.to], null)
      assert.equal(captureSquare(p, m), at(victim))
      assert.equal(notation(p, m), san)
      const next = play(p, m)
      assert.equal(next.board[m.from], null)
      assert.equal(next.board[at(victim)], null)
      assert.equal(next.board[m.to], p.board[m.from])
      assert.equal(next.halfmove, 0)
      assert.equal(next.enPassant, null)
      assert.equal(next.rights[next.turn], v !== 'plain')
      assert.equal(next.rights[p.turn], v === 'once')
      assert.equal(p.enPassant, m.to)
      assert.ok(p.board[at(victim)])
    }
  }
})

test('en passant expires immediately, even if the passed square is used for a jump', () => {
  const p = line(setup('Ka1 Pc3 Rb3 kf6 pd5', 'b'), 'd5d3')
  assert.equal(p.enPassant, at('d4'))
  assert.ok(labels(p).includes('cxd4'))
  const jump = move(p, 'b3d4')
  assert.equal(captureSquare(p, jump), jump.to)
  const next = play(p, jump)
  assert.equal(next.board[at('d3')], 'p')
  assert.equal(next.enPassant, null)
  const later = line(p, 'a1a2 f6f5')
  assert.ok(!labels(later).includes('cxd4'))
  assert.throws(() => play(later, move(p, 'c3d4')), /Illegal move/)
})

test('en passant checks both vacated squares for pins and evaluates each capturer separately', () => {
  const p = line(setup('Ka3 Pc3 rf3 kf6 pd5', 'b'), 'd5d3')
  assert.ok(!inCheck(p))
  assert.equal(p.enPassant, at('d4'))
  assert.throws(() => play(p, { from: at('c3'), to: at('d4'), jump: false }))
  const both = line(setup('Kc1 Pc3 Pe3 kf6 pd5', 'b'), 'd5d3')
  const pinned = line(setup('Kc1 Pc3 Pe3 kf6 pd5 rc6', 'b'), 'd5d3')
  const sources = (q: Position) =>
    legalMoves(q)
      .filter((m) => captureSquare(q, m) !== m.to)
      .map((m) => square(m.from))
  assert.deepEqual(sources(both), ['c3', 'e3'])
  assert.deepEqual(sources(pinned), ['e3'])
})

test('repetition distinguishes only legally available en passant targets', () => {
  for (const [pieces, available] of [
    ['Ka1 Pc3 kf6', true],
    ['Ka3 Pc3 rf3 kf6', false], // exposing the king makes the capture illegal
    ['Ka1 kf6', false], // no adjacent pawn
    ['Kc1 Pc3 Pe3 kf6 rc6', true], // only the e-pawn can capture
  ] as const) {
    const double = line(setup(pieces + ' pd5', 'b'), 'd5d3')
    const single = line(setup(pieces + ' pd4', 'b'), 'd4d3')
    assert.deepEqual(double.board, single.board)
    assert.equal(double.history.at(-1) !== single.history.at(-1), available)
  }
  const cycle = 'a1a2 f6f5 a2a1 f5f6'
  const twice = cycle + ' ' + cycle
  assert.equal(outcome(line(setup('Ka1 Pc3 kf6 pd4', 'b'), 'd4d3 ' + twice)), 'repetition')
  assert.equal(outcome(line(setup('Ka1 Pc3 kf6 pd5', 'b'), 'd5d3 ' + twice)), null)
})

test('the sole en passant reply can prevent checkmate or stalemate', () => {
  for (const [pieces, result] of [
    ['Kc2 Pb2 Pc3 Pd2 kc4 rf1', 'mate'],
    ['Ka1 Pc3 ka6 qb3 pc4', 'stalemate'],
  ] as const) {
    const p = line(setup(pieces + ' pd5', 'b'), 'd5d3')
    assert.equal(inCheck(p), result === 'mate')
    assert.deepEqual(labels(p), ['cxd4'])
    assert.equal(outcome(p), null)
    assert.ok(!inCheck(line(p, 'c3d4'), 'w'))
    const noRight = line(setup(pieces + ' pd4', 'b'), 'd4d3')
    assert.deepEqual(noRight.board, p.board)
    assert.equal(outcome(noRight), result)
  }
})

test('en passant can uncover a rook mate or grant a defensive jump that blocks the check', () => {
  const p = line(setup('Kf5 Ra2 Ra3 Pc3 kf3 pd5', 'b', 'pawn'), 'd5d3')
  assert.equal(notation(p, move(p, 'c3d4')), 'cxd4#')
  assert.equal(outcome(line(p, 'c3d4')), 'mate')
  const q = line(setup('Kf5 Ra2 Ra3 Pc3 kf3 pd5 be5', 'b', 'pawn'), 'd5d3')
  assert.equal(notation(q, move(q, 'c3d4')), 'cxd4+')
  assert.deepEqual(labels(line(q, 'c3d4')), ['Be5~d3+'])
})

test('both colours must promote, capture promotions preserve the chosen type and can later jump', () => {
  const p = setup('Kf1 Pa5 kf5 rb6')
  const options = legalMoves(p).filter((m) => m.from === at('a5'))
  assert.deepEqual(options.map((m) => notation(p, m)).sort(), [
    'a6=B',
    'a6=Q',
    'a6=R',
    'axb6=B',
    'axb6=Q',
    'axb6=R',
  ])
  assert.throws(() => play(p, { from: at('a5'), to: at('a6'), jump: false }))
  const q = line(p, 'a5b6R f5e4 b6d5')
  assert.equal(q.board[at('d5')], 'R')
  assert.ok(!q.rights.w)
  const r = line(setup('ka6 pf2 Ke5 Re1', 'b'), 'f2e1Q')
  assert.equal(r.board[at('e1')], 'q')
  assert.equal(r.halfmove, 0)
  assert.ok(inCheck(r))
})

test('algebraic notation disambiguates same-type moves by file, rank or both', () => {
  const p = setup('Kf1 Ra3 Re3 kf6')
  assert.equal(notation(p, move(p, 'a3c3')), 'Rac3')
  const q = setup('Kf1 Ra1 Ra5 kf6')
  assert.equal(notation(q, move(q, 'a1a3')), 'R1a3')
  const r = setup('Kf1 Qa1 Qa5 Qe1 kf4')
  assert.equal(notation(r, move(r, 'a1c3')), 'Qa1c3')
})

test('only bare kings or a single bishop draw automatically by material', () => {
  for (const s of ['Ka1 kf6', 'Ka1 kf6 Bc4', 'Ka1 kf6 bc4']) {
    const p = setup(s)
    assert.equal(outcome(p), 'material')
    assert.throws(() => play(p, legalMoves(p)[0]!), /over/)
  }
  for (const s of ['Ka1 kf6 Bc4 bd3', 'Ka1 kf6 Ra3', 'Ka1 kf6 Pa2']) {
    assert.equal(outcome(setup(s)), null)
  }
})

test('stalemate and mate outrank a simultaneous quiet draw', () => {
  const p = setup('Ka1 kc2 qb3')
  p.halfmove = 60
  assert.equal(outcome(p), 'stalemate')
  const q = setup('Ka1 kc2 qb2')
  q.halfmove = 60
  assert.equal(outcome(q), 'mate')
})

test('the 60th quiet half-move draws, a pawn push or capture resets the count', () => {
  const p = setup('Ka1 Rb1 Pc2 kf6 rb5')
  p.halfmove = 59
  assert.equal(outcome(p), null)
  assert.equal(outcome(line(p, 'b1d2')), 'quiet')
  assert.equal(line(p, 'c2c3').halfmove, 0)
  assert.equal(line(p, 'b1b5').halfmove, 0)
})

test('threefold includes the initial state, with exact turn and historical rights', () => {
  const p = line(setup('Kf1 Ra1 ke6 ra6', 'b'), 'e6f6')
  const q = line(p, 'a1b3 f6e6 b3b1 e6f5 b1a1 f5f6')
  assert.deepEqual(p.board, q.board)
  assert.equal(p.turn, q.turn)
  assert.notEqual(p.history.at(-1), q.history.at(-1))
  const cycle = 'a1b1 f6e6 b1a1 e6f6'
  const r = line(q, cycle)
  assert.equal(outcome(r), null)
  const s = line(r, cycle)
  assert.equal(outcome(s), 'repetition')
  assert.throws(() => play(s, move(s, 'a1b1')), /over/)
})

test('all seven puzzles are reachable, distinct and have exactly one mate in one', () => {
  const seen = new Set<string>()
  const sides = new Set<Color>()
  let jumps = 0
  assert.equal(puzzles.length, 7)
  for (const puzzle of puzzles) {
    const plies = puzzle.line.split(' ')
    assert.ok(plies.length >= 8 && plies.length <= 26)
    assert.ok(plies.every((s) => /^[a-f][1-6][a-f][1-6]$/.test(s)))
    const p = line(initial('once', false, 6, 'old'), puzzle.line)
    assert.equal(outcome(p), null)
    const mates = legalMoves(p).filter((m) => outcome(play(p, m)) === 'mate')
    assert.deepEqual(mates, [move(p, puzzle.solution)])
    assert.equal(mates[0]!.promotion, undefined)
    if (mates[0]!.jump) jumps++
    seen.add(p.board.map((pc) => pc ?? '.').join(''))
    sides.add(p.turn)
  }
  assert.equal(seen.size, puzzles.length)
  assert.equal(sides.size, 2)
  assert.ok(jumps >= 4 && jumps <= 5)
})

test('modern boards have real knights only on 7×7 and 8×8, independent of jump rights', () => {
  for (const [size, rank, destinations] of [
    [6, 'RBQKBR', []],
    [7, 'RBQKBNR', ['Ne3', 'Ng3']],
    [8, 'RNBQKBNR', ['Na3', 'Nc3', 'Nf3', 'Nh3']],
  ] as const) {
    for (const variant of ['plain', 'once', 'pawn'] as const) {
      const p = initial(variant, false, size)
      assert.equal(p.setup, 'standard')
      assert.equal(p.board.slice(-size).join(''), rank)
      assert.equal(p.board.slice(0, size).join(''), rank.toLowerCase())
      const knightMoves = legalMoves(p).filter((m) => p.board[m.from] === 'N')
      assert.deepEqual(knightMoves.map((m) => notation(p, m)).sort(), destinations)
      for (const m of knightMoves) {
        assert.equal(m.jump, false)
        assert.deepEqual(play(p, m).rights, p.rights)
        assert.throws(() => play(p, { ...m, jump: true }))
      }
    }
  }
  assert.ok(!legalMoves(setup('Kd1 Ra1 Rg1 kd7', 'w', 'once', 7)).some((m) => m.castle))
  assert.ok(!legalMoves(setup('Ka1 Pf5 ka6')).some((m) => m.promotion === 'N'))
})

test('knights capture, give unblockable check, respect pins and count as minor pieces', () => {
  for (const size of [7, 8] as const) {
    const p = setup('Ka1 Nc2 pd4 kf5', 'w', 'once', size)
    const capture = move(p, 'c2d4')
    assert.equal(notation(p, capture), 'Nxd4+')
    const q = play(p, capture)
    assert.ok(inCheck(q))
    assert.ok(q.rights.w)
    assert.equal(outcome(q), 'material')
    assert.equal(outcome(setup('Ka1 nf6 kg7', 'w', 'once', size)), 'material')
    assert.equal(outcome(setup('Ka1 Nf2 Nd1 kg7', 'w', 'once', size)), null)
    const checked = setup('Ke2 nf4 Ra1 Qa3 kg7', 'w', 'once', size)
    assert.ok(inCheck(checked))
    assert.ok(legalMoves(checked).every((m) => !m.jump))
    const pinned = setup('Kc1 Nc3 rc7 kg7', 'w', 'once', size)
    assert.ok(!legalMoves(pinned).some((m) => m.from === at('c3', size)))
    const attacked = setup('Kc3 Ra1 na5 ka7', 'w', 'plain', size)
    // The knight is pinned to its king, but still attacks b3 and c4.
    assert.ok(!labels(attacked).some((s) => s === 'Kb3' || s === 'Kc4'))
  }
})

test('active jumps can recapture, including pawn captures that unlock a fresh response', () => {
  for (const size of [6, 7, 8] as const) {
    for (const slider of ['R', 'B', 'Q']) {
      for (const attacker of ['b', 'p']) {
        const units = 'Kb1 ' + slider + 'a1 Pb3 kf5 ' + attacker + 'c4'
        const p = line(setup(units, 'b', 'pawn', size), 'c4b3')
        assert.deepEqual(p.rights, { w: true, b: false })
        const m = move(p, 'a1b3')
        assert.equal(m.jump, true)
        assert.equal(capturedPiece(p, m), attacker)
        assert.equal(notation(p, m), slider + 'a1~xb3')
        const next = play(p, m)
        assert.equal(next.board[m.to], slider)
        assert.equal(next.halfmove, 0)
        assert.deepEqual(next.rights, { w: false, b: attacker === 'p' })
        assert.throws(() => play({ ...p, setup: 'old' }, m))
      }
    }
    const p = setup('Kf1 Rc3 Bb5 Pa2 ka6 pd5', 'w', 'once', size)
    const jump = move(p, 'c3d5')
    assert.equal(jump.jump, true)
    assert.equal(play(p, jump).rights.w, false)
    assert.ok(!legalMoves(p).some((m) => m.from === at('c3', size) && m.to === at('b5', size)))
    assert.throws(() => play({ ...p, variant: 'plain' }, jump))
  }
})

test('a special jump can take a checking piece but never attacks the king or bypasses a pin', () => {
  // A black pawn on b2 attacks c1. The rook can take it from d1.
  const checked = setup('Kc1 Rd1 ka6 pb2')
  assert.ok(inCheck(checked))
  assert.equal(notation(checked, move(checked, 'd1b2')), 'Rd1~xb2')
  assert.ok(!inCheck(line(checked, 'd1b2'), 'w'))
  const pinned = setup('Ka1 Ra2 ra6 pc3 kf6')
  assert.ok(!legalMoves(pinned).some((m) => m.jump))
  const near = setup('Ka1 Rc3 kd5')
  assert.ok(!inCheck(near, 'b'))
  assert.ok(!legalMoves(near).some((m) => m.to === at('d5')))
  assert.ok(!inCheck(setup('Kc3 rd5 kf6')))
})

// Published perft reference positions 1 and 2. Count move paths without
// shortcutting at adjudicated draws, just as a chess move generator does.
function perft(p: Position, depth: number): number {
  const moves = legalMoves(p)
  if (depth === 1) return moves.length
  return moves.reduce((n, m) => n + perft(applyLegal(p, m), depth - 1), 0)
}

test('plain standard chess matches reference perft including Kiwipete with all castling rights', () => {
  const p = initial('plain', false, 8)
  assert.deepEqual([1, 2, 3, 4].map((n) => perft(p, n)), [20, 400, 8902, 197281])
  const ranks = ['r...k..r', 'p.ppqpb.', 'bn..pnp.', '...PN...', '.p..P...', '..N..Q.p', 'PPPBBPPP', 'R...K..R']
  p.board = [...ranks.join('')].map((pc) => pc === '.' ? null : pc as Piece)
  assert.deepEqual([1, 2, 3].map((n) => perft(p, n)), [48, 2039, 97862])
})

test('orthodox castling uses king destinations, moves both pieces, and marks checks', () => {
  for (const [units, side, name, san, king, rook] of [
    ['Ke1 Rh1 kf8', 'w', 'e1g1', 'O-O+', 'g1', 'f1'],
    ['Ke1 Ra1 kd8', 'w', 'e1c1', 'O-O-O+', 'c1', 'd1'],
    ['ke8 rh8 Kf1', 'b', 'e8g8', 'O-O+', 'g8', 'f8'],
    ['ke8 ra8 Kd1', 'b', 'e8c8', 'O-O-O+', 'c8', 'd8'],
  ] as const) {
    const p = setup(units, side, 'once', 8)
    const before = structuredClone(p)
    const m = move(p, name)
    assert.equal(m.castle, king[0] === 'g' ? 'k' : 'q')
    assert.equal(notation(p, m), san)
    assert.throws(() => play(p, { ...m, castle: undefined }))
    assert.throws(() => play(p, { ...m, castle: m.castle === 'k' ? 'q' : 'k' }))
    assert.throws(() => play(p, { ...m, jump: true }))
    const q = play(p, m)
    assert.equal(q.board[at(king, 8)], side === 'w' ? 'K' : 'k')
    assert.equal(q.board[at(rook, 8)], side === 'w' ? 'R' : 'r')
    assert.equal(q.board.filter(Boolean).length, 3)
    assert.deepEqual(q.castling[side], { k: null, q: null })
    assert.deepEqual(q.rights, p.rights)
    assert.equal(q.halfmove, 1)
    assert.deepEqual(p, before)
  }
})

test('castling forbids check, attacked king paths, all obstructions, but permits attacked rook paths', () => {
  for (const [extra, allowed] of [
    ['re8', []], // in check
    ['rf8', ['q']], // through check
    ['rg8', ['q']], // into check
    ['nc3', ['k']], // attacks d1
    ['pe2', []], // attacks d1 and f1
    ['ra8 rb8 rh8', ['k', 'q']], // only the rooks and b1 attacked
    ['Bb1', ['k']], // blocks only the rook on a1
    ['Ng1', ['q']],
    ['Bf1 Qc1', []],
  ] as const) {
    const p = setup('Ke1 Ra1 Rh1 kb7 ' + extra, 'w', 'plain', 8)
    assert.deepEqual(legalMoves(p).filter((m) => m.castle).map((m) => m.castle), allowed, extra)
  }
})

test('rook moves, king moves, and captures revoke only the applicable rights and change repetition', () => {
  const p = line(initial('plain', false, 8), 'h2h3 h7h6')
  const cycle = 'h1h2 h8h7 h2h1 h7h8'
  const q = line(p, cycle)
  assert.deepEqual(q.board, p.board)
  assert.notEqual(q.history.at(-1), p.history.at(-1))
  assert.deepEqual(q.castling, { w: { k: null, q: 56 }, b: { k: null, q: 0 } })
  assert.equal(outcome(line(q, cycle)), null)
  // The first repeated position with both short rights lost has both
  // rooks on their second ranks, two plies before a third full cycle.
  assert.equal(outcome(line(q, cycle + ' h1h2 h8h7')), 'repetition')
  const king = line(initial('plain', false, 8), 'e2e4 e7e5 e1e2 e8e7 e2e1 e7e8')
  assert.deepEqual(king.castling, { w: { k: null, q: null }, b: { k: null, q: null } })
  const duel = setup('Ke1 Ra1 Rh1 ke8 ra8 rh8', 'w', 'once', 8)
  const trade = line(duel, 'a1a8')
  assert.deepEqual(trade.castling, { w: { k: 63, q: null }, b: { k: 7, q: null } })
  assert.equal(line(duel, 'a1b3').castling.w.q, null)
  const jumping = setup('Ke1 Bf7 ke8 rh8', 'w', 'once', 8)
  assert.equal(line(jumping, 'f7h8').castling.b.k, null)
})

test('Scharnagl ordering, all 960 unique legal arrays, both castles for both colors on clear boards', () => {
  const ranks = new Set<string>()
  for (let id = 0; id < 960; id++) {
    const p = initial('plain', false, 8, id)
    const rank = p.board.slice(-8).join('')
    ranks.add(rank)
    assert.equal(p.setup, id)
    assert.equal(p.board.slice(0, 8).join(''), rank.toLowerCase())
    assert.equal([...rank].sort().join(''), 'BBKNNQRR')
    assert.notEqual(rank.indexOf('B') % 2, rank.lastIndexOf('B') % 2)
    assert.ok(rank.indexOf('R') < rank.indexOf('K') && rank.indexOf('K') < rank.lastIndexOf('R'))
    for (const color of ['w', 'b'] as const) {
      const white = color === 'w'
      const base = white ? 56 : 0
      for (const wing of ['k', 'q'] as const) {
        const short = wing === 'k'
        const king = base + rank.indexOf('K')
        const rook = base + (short ? rank.lastIndexOf('R') : rank.indexOf('R'))
        const kingTo = base + (short ? 6 : 2)
        const rookTo = base + (short ? 5 : 3)
        // Clear the back rank except for the tested pair, leaving the
        // opposite king far away and off the rook's file.
        const board = Array<Piece | null>(64).fill(null)
        board[king] = white ? 'K' : 'k'
        board[rook] = white ? 'R' : 'r'
        board[(white ? 0 : 56) + ((rook + 1) % 8)] = white ? 'k' : 'K'
        const clear = { ...p, turn: color, board }
        const castles = legalMoves(clear).filter((m) => m.castle)
        assert.deepEqual(castles, [{ from: king, to: rook, jump: false, castle: wing }], String(id))
        const m = castles[0]
        assert.equal(capturedPiece(clear, m), null)
        assert.deepEqual(castleSquares(clear, m), { kingTo, rookFrom: rook, rookTo })
        const after = play(clear, m)
        assert.equal(after.board[kingTo], white ? 'K' : 'k')
        assert.equal(after.board[rookTo], white ? 'R' : 'r')
        assert.equal(after.board.filter(Boolean).length, 3)
        assert.equal(after.halfmove, 1)
        assert.deepEqual(after.castling[color], { k: null, q: null })
        assert.equal(after.setup, id)
      }
    }
  }
  const ordered = [...ranks]
  assert.equal(ranks.size, 960)
  assert.equal(ordered[0], 'BBQNNRKR')
  assert.equal(ordered[1], 'BQNBNRKR')
  assert.equal(ordered[518], 'RNBQKBNR')
  assert.equal(ordered[959], 'RKRNNQBB')
  for (const invalid of [-1, 960, 1.5, NaN, Infinity]) {
    assert.throws(() => initial('plain', false, 8, invalid), RangeError)
  }
  for (const size of [6, 7] as const) assert.throws(() => initial('plain', false, size, 518), RangeError)
})

test('Chess960 handles stationary and swapping pieces, discovered attacks and long king paths', () => {
  // #249 NRKBBQNR. Moving the b-rook would expose the stationary c-king.
  const exposed = setup('Kc1 Rb1 ra1 kh8', 'w', 'plain', 8, 249)
  assert.equal(inCheck(exposed), false)
  assert.ok(!legalMoves(exposed).some((m) => m.castle))
  // #15 QNNRKRBB. The king passes through a stationary, attacked rook.
  const crossing = setup('Ke1 Rf1 rf8 kh8', 'w', 'plain', 8, 15)
  assert.ok(!legalMoves(crossing).some((m) => m.castle))
  // #959 RKRNNQBB. With the other rook removed, the king crosses c,d,e,f.
  for (const obstacle of ['rc8', 'rd8', 're8', 'rf8', 'rg8', 'Nd1', 'Be1']) {
    const p = setup('Kb1 Rc1 kh8 ' + obstacle, 'w', 'plain', 8, 959)
    assert.ok(!legalMoves(p).some((m) => m.castle), obstacle)
  }
  // #3 and #74 allow immediate swaps, with all other pieces still in place.
  for (const [id, name, san] of [[3, 'f1g1', 'O-O'], [74, 'd1c1', 'O-O-O']] as const) {
    const p = initial('once', false, 8, id)
    const m = move(p, name)
    assert.equal(notation(p, m), san)
    const after = play(p, m)
    assert.equal(after.board[m.from], 'R')
    assert.equal(after.board[m.to], 'K')
    assert.equal(after.board.filter(Boolean).length, 32)
    assert.deepEqual(after.rights, p.rights)
  }
  // #12 QBNNRKBR. Normal Kg1 and king-to-rook O-O are distinct legal moves.
  const options = setup('Kf1 Rh1 ka8', 'w', 'plain', 8, 12)
  assert.equal(notation(options, move(options, 'f1g1')), 'Kg1')
  assert.equal(notation(options, move(options, 'f1h1')), 'O-O')
  assert.equal(line(options, 'f1g1').board[63], 'R')
  assert.equal(line(options, 'f1h1').board[61], 'R')
})

test('tactical search includes special captures, underpromotions and direct or discovered jump checks', () => {
  for (const [p, coords] of [
    [line(setup('Kf5 Ra2 Ra3 Pc3 kf3 pd5', 'b', 'pawn'), 'd5d3'), 'c3d4'],
    [setup('Kc3 Pf7 kh7 pg7 pg6 bg8 rh8 ph6', 'w', 'plain', 8), 'f7f8N'],
    [setup('Kb1 Ra1 pb3 kf5'), 'a1b3'],
    [setup('Kb1 Rb5 kf6 pe5 pf5 be3'), 'b5d6'],
    // The bishop opens the rook's file without itself attacking a6.
    [setup('Kf1 Ra1 Ba2 ka6'), 'a2c3'],
  ] as const) {
    const before = structuredClone(p)
    assert.ok(!inCheck(p))
    const expected = notation(p, move(p, coords))
    assert.ok(tacticalMoves(p).some((m) => notation(p, m) === expected), expected)
    assert.deepEqual(p, before)
  }
  const opening = initial('plain', false, 8)
  assert.deepEqual(tacticalMoves(opening), [])
  assert.equal(outcome(opening), null)
})

test('fast outcome, tactical search and notation match full generation across layouts and variants', () => {
  for (const [size, layout] of [
    [6, 'standard'], [6, 'old'], [7, 'standard'], [8, 'standard'], [8, 3], [8, 518], [8, 959],
  ] as const) {
    for (const v of ['plain', 'pawn', 'once'] as const) {
      let p = initial(v, false, size, layout)
      for (let ply = 0; ply < 40; ply++) {
        const legal = legalMoves(p)
        const result = outcome(p, legal)
        assert.equal(outcome(p), result)
        const tactics = legal.filter(
          (m) => capturedPiece(p, m) || m.promotion || (m.jump && inCheck(applyLegal(p, m))),
        )
        assert.deepEqual(tacticalMoves(p), tactics)
        if (result) break
        const m = legal[(ply * 17 + 5) % legal.length]
        const next = applyLegal(p, m)
        const san = notation(p, m, next)
        assert.equal(san, notation(p, m))
        assert.equal(san.endsWith('#'), outcome(next, legalMoves(next)) === 'mate')
        assert.equal(/[+#]$/.test(san), inCheck(next))
        p = next
      }
    }
  }
})
