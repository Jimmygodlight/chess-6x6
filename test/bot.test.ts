import assert from 'node:assert/strict'
import test from 'node:test'
import { chooseMove } from '../src/bot.ts'
import { captureSquare, initial, legalMoves, notation, outcome, play, square } from '../src/engine.ts'
import type { Piece } from '../src/engine.ts'

test('every level finds the sole mating leap on each board size', () => {
  // In each corner an ordinary rook check runs into a bishop capture.
  // The last case flips the colours and puts the mating square on rank 1.
  for (const [size, turn, target, pieces] of [
    [6, 'w', 'd6', { b1: 'K', b5: 'R', f6: 'k', e3: 'b', e5: 'p', f5: 'p' }],
    [7, 'w', 'e7', { c2: 'K', c6: 'R', g7: 'k', f4: 'b', f6: 'p', g6: 'p' }],
    [8, 'b', 'f1', { d6: 'k', d2: 'r', h1: 'K', g4: 'B', g2: 'P', h2: 'P' }],
  ] as const) {
    const p = initial('once', false, size)
    const units: Record<string, Piece> = pieces
    p.turn = turn
    p.board = p.board.map((_, i) => units[square(i, size)] ?? null)
    p.history = []
    assert.equal(legalMoves(p).filter((m) => outcome(play(p, m)) === 'mate').length, 1)
    for (const level of ['easy', 'medium', 'hard'] as const) {
      const move = chooseMove(p, level)
      assert.ok(move?.jump)
      assert.equal(square(move.to, size), target)
      const end = play(p, move)
      assert.equal(outcome(end), 'mate')
      assert.equal(chooseMove(end, level), null)
    }
  }
})

test('larger boards support legal opening moves by both sides', () => {
  for (const size of [7, 8] as const) {
    let p = initial('once', false, size)
    for (const level of ['easy', 'medium'] as const) {
      const move = chooseMove(p, level)
      assert.ok(move)
      p = play(p, move)
      assert.equal(p.size, size)
    }
    assert.equal(p.turn, 'w')
  }
})

test('a checking queen on the extended back rank can be won instead of fleeing', () => {
  for (const size of [7, 8] as const) {
    const p = initial('plain', false, size)
    p.board.fill(null)
    p.history = []
    p.board[0] = 'k'
    p.board[size * (size - 1) + 1] = 'K'
    p.board[size * size - 2] = 'q'
    p.board[size * size - 1] = 'R'
    const move = chooseMove(p, 'easy')
    assert.ok(move)
    assert.equal(p.board[move.to], 'q')
  }
})

test('Black declines a poisoned pawn that would unlock a mating jump', () => {
  const p = initial('pawn')
  const pieces: Record<string, Piece> = { b1: 'K', b5: 'R', e3: 'P', f6: 'k', f4: 'b', e5: 'p', f5: 'p' }
  p.turn = 'b'
  p.board = p.board.map((_, i) => pieces[square(i)] ?? null)
  p.history = []
  const capture = legalMoves(p).find((m) => square(m.to) === 'e3')
  assert.ok(capture)
  const chosen = chooseMove(p, 'medium')
  assert.ok(chosen)
  assert.notDeepEqual(chosen, capture)
  const after = play(p, capture)
  const reply = chooseMove(after, 'medium')
  assert.ok(reply?.jump)
  assert.equal(outcome(play(after, reply)), 'mate')
})

test('the bot can clear the third rank for checkmate with en passant', () => {
  // ...c5-c3 bxc4 e.p. removes both blockers between Rf3 and Ka3.
  const p = initial('plain')
  const pieces: Record<string, Piece> = { a5: 'K', f2: 'R', f3: 'R', b3: 'P', a3: 'k', c5: 'p' }
  p.turn = 'b'
  p.board = p.board.map((_, i) => pieces[square(i)] ?? null)
  p.history = []
  const push = legalMoves(p).find((m) => square(m.to) === 'c3')
  assert.ok(push)
  const q = play(p, push)
  const capture = chooseMove(q, 'medium')
  assert.ok(capture)
  assert.equal(square(capture.to), 'c4')
  assert.equal(square(captureSquare(q, capture)), 'c3')
  assert.equal(outcome(play(q, capture)), 'mate')
})

test('search is deterministic, respects the ruleset and leaves its input untouched', () => {
  for (const variant of ['plain', 'once', 'pawn'] as const) {
    const p = initial(variant)
    const snapshot = structuredClone(p)
    const move = chooseMove(p, 'easy')
    assert.ok(move)
    assert.deepEqual(chooseMove(p, 'easy'), move)
    assert.deepEqual(p, snapshot)
    assert.equal(play(p, move).turn, 'b')
  }
})

test('an automatic draw stops search even with legal moves on the board', () => {
  const p = initial()
  p.halfmove = 60
  assert.ok(legalMoves(p).length > 0)
  assert.equal(chooseMove(p, 'hard'), null)
})

test('a quiet jump can be the only escape from check', () => {
  const p = initial('once')
  const pieces: Record<string, Piece> = { c3: 'K', c6: 'R', a4: 'P', a6: 'k', c4: 'b', a5: 'p' }
  p.turn = 'b'
  p.board = p.board.map((_, i) => pieces[square(i)] ?? null)
  p.history = []
  p.rights.w = false
  const replies = legalMoves(p)
  assert.deepEqual(replies.map((m) => notation(p, m)), ['Bc4~b6'])
  for (const level of ['easy', 'medium', 'hard'] as const) {
    assert.deepEqual(chooseMove(p, level), replies[0])
  }
})

test('every level sees knight mates, underpromotion, jump captures and a Chess960 castling mate', () => {
  for (const [size, variant, layout, units, expected] of [
    [7, 'once', 'standard', 'Kc2 Nd4 kg7 rf7 pf6 pg6', 'Ne6#'],
    [8, 'plain', 'standard', 'Kc3 Ne5 kh8 rg8 pg7 ph7', 'Nf7#'],
    [8, 'plain', 'standard', 'Kc3 Pf7 kh7 pg7 pg6 bg8 rh8 ph6', 'f8=N#'],
    [6, 'once', 'standard', 'Kb1 Rb5 kf6 be3 pe5 pf5 bd6', 'Rb5~xd6#'],
    [8, 'plain', 12, 'Kf1 Rh1 kf8 pe7 pg7 rg8 re8', 'O-O#'],
  ] as const) {
    const p = initial(variant, false, size, layout)
    const pieces = new Map(units.split(' ').map((unit) => [unit.slice(1), unit[0] as Piece]))
    p.board = p.board.map((_, i) => pieces.get(square(i, size)) ?? null)
    p.history = []
    assert.equal(legalMoves(p).filter((m) => outcome(play(p, m)) === 'mate').length, 1)
    for (const level of ['easy', 'medium', 'hard'] as const) {
      const move = chooseMove(p, level)
      assert.ok(move)
      assert.equal(notation(p, move), expected)
      assert.equal(outcome(play(p, move)), 'mate')
    }
  }
})
