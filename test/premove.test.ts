import assert from 'node:assert/strict'
import test from 'node:test'
import {
  capturedPiece,
  colorOf,
  initial,
  legalMoves,
  outcome,
  play,
  square,
  type BoardSize,
  type Color,
  type Move,
  type Piece,
  type Position,
  type Setup,
  type Variant,
} from '../src/engine.ts'
import { premoveOptions, resolvePremove } from '../src/premove.ts'

const sizes = [6, 7, 8] as const

function position(
  units: string,
  size: BoardSize = 6,
  variant: Variant = 'plain',
  setup: Setup = 'standard',
  turn: Color = 'b',
) {
  const p = initial(variant, false, size, setup)
  const pieces = new Map(units.split(' ').map((u) => [u.slice(1), u[0] as Piece]))
  p.board = p.board.map((_, i) => pieces.get(square(i, size)) ?? null)
  assert.equal(p.board.filter(Boolean).length, pieces.size)
  p.turn = turn
  p.history = []
  return p
}

function name(p: Position, m: Move) {
  return square(m.from, p.size) + square(m.to, p.size) + (m.promotion ?? '')
}

function find(p: Position, candidates: Move[], text: string) {
  const move = candidates.find((m) => name(p, m) === text)
  assert.ok(move, 'Missing ' + text + ' on ' + p.size + '×' + p.size)
  return move
}

function queue(p: Position, text: string) {
  const waiting = p.turn === 'w' ? 'b' : 'w'
  return find(p, premoveOptions(p, waiting), text)
}

function after(p: Position, text: string) {
  return play(p, find(p, legalMoves(p), text))
}

function resolved(p: Position, queued: Move) {
  const actual = resolvePremove(p, p.turn, queued)
  assert.ok(actual, 'Expected valid premove ' + name(p, queued))
  assert.deepEqual(actual, find(p, legalMoves(p), name(p, queued)))
  return actual
}

test('options belong only to the waiting player, are unique, and never mutate a position', () => {
  for (const size of sizes) {
    for (const variant of ['plain', 'once', 'pawn'] as const) {
      const p = initial(variant, false, size)
      const before = structuredClone(p)
      assert.deepEqual(premoveOptions(p, 'w'), [])
      const options = premoveOptions(p, 'b')
      assert.ok(options.length)
      assert.equal(new Set(options.map((m) => name(p, m))).size, options.length)
      for (const m of options) {
        assert.equal(colorOf(p.board[m.from]!), 'b')
        assert.ok(m.to >= 0 && m.to < p.board.length && m.from !== m.to)
        assert.notEqual(p.board[m.to]?.toUpperCase(), 'K')
        if (m.jump) assert.match(p.board[m.from]!, /^[rbq]$/)
        if (m.castle) assert.equal(size, 8)
        assert.equal(resolvePremove(p, 'b', m), undefined)
      }
      assert.equal(options.some((m) => m.jump), variant !== 'plain')
      assert.deepEqual(p, before)
    }
  }
})

test('a recapture can target a friendly piece, but cancels if that piece survives', () => {
  for (const size of sizes) {
    const p = position('Kf1 Ra1 Pa3 bb4 kf6', size)
    const queued = queue(p, 'a1a3')
    const capture = after(p, 'b4a3')
    assert.equal(capturedPiece(capture, resolved(capture, queued)), 'b')
    assert.equal(resolvePremove(after(p, 'f6e6'), 'w', queued), undefined)
  }
})

test('sliders can anticipate a single opposing blocker moving away, or cancel if it stays', () => {
  const p = position('Kf1 Ra1 ba2 kf6')
  const queued = queue(p, 'a1a4')
  resolved(after(p, 'a2b3'), queued)
  assert.equal(resolvePremove(after(p, 'f6e6'), 'w', queued), undefined)
  for (const units of ['Kf1 Ra1 Pa2 kf6', 'Kf1 Ra1 ba2 ba3 kf6']) {
    const blocked = position(units)
    assert.ok(!premoveOptions(blocked, 'w').some((m) => name(blocked, m) === 'a1a4'))
  }
})

test('a legal en passant reply can clear two blockers for a rook premove', () => {
  for (const size of sizes) {
    const p = position('Ka1 Ra4 Pb2 pc4 kf6', size, 'plain', 'standard', 'w')
    const pushed = after(p, 'b2b4')
    const queued = queue(pushed, 'a4d4')
    const reply = after(pushed, 'c4b3')
    resolved(reply, queued)
    assert.equal(resolvePremove(after(pushed, 'f6e6'), 'w', queued), undefined)
    const expired = { ...pushed, enPassant: null }
    assert.ok(!premoveOptions(expired, 'w').some((m) => name(expired, m) === 'a4d4'))
  }
})

test('saved noncapture games can queue a jump if an opposing blocker moves away', () => {
  const p = position('Kf1 Ra1 bb3 kf6', 6, 'once', 'old')
  const queued = queue(p, 'a1b3')
  assert.equal(queued.jump, true)
  resolved(after(p, 'b3a4'), queued)
  assert.equal(resolvePremove(after(p, 'f6e6'), 'w', queued), undefined)
})

test('no castling premove through friendly pieces, including Chess960 rook paths', () => {
  for (const layout of ['standard', 518, 0] as const) {
    const p = initial('plain', false, 8, layout)
    assert.ok(!premoveOptions(p, 'b').some((m) => m.castle))
  }
  const p = position('Ke1 Ra1 kh8 bb1', 8)
  const queued = queue(p, 'e1c1')
  assert.equal(queued.castle, 'q')
  resolved(after(p, 'b1a2'), queued)
  assert.equal(resolvePremove(after(p, 'h8h7'), 'w', queued), undefined)
})

test('diagonal pawn premoves require a capture after the reply, even when initially empty', () => {
  for (const size of sizes) {
    const p = position('Ka1 Pb2 pc4 ba4 kf6', size)
    const queued = queue(p, 'b2c3')
    assert.equal(resolvePremove(after(p, 'f6e6'), 'w', queued), undefined)
    const q = after(p, 'c4c3')
    assert.equal(capturedPiece(q, resolved(q, queued)), 'p')
    const push = queue(p, 'b2b4')
    resolved(q, push)
    assert.equal(resolvePremove(after(p, 'a4b3'), 'w', push), undefined)
  }
})

test('a friendly blocker rules out a double push but an opponent can move clear', () => {
  for (const size of sizes) {
    for (const blocker of ['Ba3', 'Ba4']) {
      const p = position('Kf1 Pa2 kf6 ' + blocker, size)
      assert.ok(!premoveOptions(p, 'w').some((m) => name(p, m) === 'a2a4'))
    }
    const p = position('Kf1 Pa2 kf6 ba3', size)
    const queued = queue(p, 'a2a4')
    resolved(after(p, 'a3b4'), queued)
    assert.equal(resolvePremove(after(p, 'f6e6'), 'w', queued), undefined)
  }
})

test('both colors can anticipate en passant, including the varying upper pawn rank', () => {
  for (const size of sizes) {
    const white = position('Ka1 Pd' + (size - 3) + ' pe' + (size - 1) + ' kf' + size, size)
    const w = queue(white, 'd' + (size - 3) + 'e' + (size - 2))
    const pushed = after(white, 'e' + (size - 1) + 'e' + (size - 3))
    assert.equal(pushed.enPassant, w.to)
    assert.equal(capturedPiece(pushed, resolved(pushed, w)), 'p')
    const black = position('Ka1 pd4 Pe2 kf' + size, size, 'plain', 'standard', 'w')
    const b = queue(black, 'd4e3')
    const reply = after(black, 'e2e4')
    assert.equal(reply.enPassant, b.to)
    assert.equal(capturedPiece(reply, resolved(reply, b)), 'P')
  }
  const legacy = initial('plain', true)
  const choices = premoveOptions(legacy, 'b').map((m) => name(legacy, m))
  assert.ok(choices.includes('a5a4'))
  assert.ok(!choices.includes('a5a3'))
})

test('pawn-loss powers allow immediate jump recaptures only after a pawn is taken', () => {
  for (const size of sizes) {
    for (const slider of ['R', 'B', 'Q']) {
      const units = 'Kb1 ' + slider + 'a1 Pb3 pc4 kf5'
      const p = position(units, size, 'pawn')
      assert.equal(p.rights.w, false)
      const queued = queue(p, 'a1b3')
      assert.equal(queued.jump, true)
      const q = after(p, 'c4b3')
      const actual = resolved(q, queued)
      assert.equal(capturedPiece(q, actual), 'p')
      assert.deepEqual(play(q, actual).rights, { w: false, b: true })
      const quiet = after(p, 'f5e6')
      assert.equal(resolvePremove(quiet, 'w', queue(p, 'a1c2')), undefined)
      const old = position(units, size, 'pawn', 'old')
      assert.ok(!premoveOptions(old, 'w').some((m) => name(old, m) === 'a1b3'))
      assert.equal(resolvePremove(after(old, 'c4b3'), 'w', queued), undefined)
    }
  }
})

test('a knight recapture needs no power and a spent special jump stays spent', () => {
  for (const size of [7, 8] as const) {
    const p = position('Ka1 Nc2 Pd4 Ra2 pe5 kf6', size, 'once')
    p.rights.w = false
    assert.ok(!premoveOptions(p, 'w').some((m) => m.jump))
    const queued = queue(p, 'c2d4')
    assert.equal(queued.jump, false)
    const q = after(p, 'e5d4')
    assert.equal(capturedPiece(q, resolved(q, queued)), 'p')
    assert.equal(resolvePremove(q, 'w', { ...queued, jump: true }), undefined)
  }
})

test('quiet and capture promotions preserve the chosen piece for each board and setup', () => {
  for (const size of sizes) {
    for (const setup of ['standard', 'old'] as const) {
      const p = position('Kf1 Pa' + (size - 1) + ' rb' + size + ' kf' + size, size, 'plain', setup)
      const q = after(p, 'f' + size + 'e' + size)
      const pieces = size > 6 && setup !== 'old' ? 'QRBN' : 'QRB'
      for (const target of ['a', 'b']) {
        const prefix = 'a' + (size - 1) + target + size
        const options = premoveOptions(p, 'w').filter((m) => name(p, m).startsWith(prefix))
        assert.deepEqual(options.map((m) => m.promotion).sort(), [...pieces].sort())
        for (const m of options) {
          assert.equal(play(q, resolved(q, m)).board[m.to], m.promotion)
          assert.equal(resolvePremove(q, 'w', { ...m, promotion: undefined }), undefined)
        }
      }
    }
  }
  const black = position('Kf1 Rb1 pa2 kf8', 8, 'plain', 'standard', 'w')
  const q = after(black, 'f1e1')
  const knight = resolved(q, queue(black, 'a2b1N'))
  assert.equal(play(q, knight).board[knight.to], 'n')
})

test('castling validates the exact wing and all king path squares after the opponent moves', () => {
  const p = position('Ke1 Ra1 Rh1 kg8 rb8', 8)
  const short = queue(p, 'e1g1')
  const long = queue(p, 'e1c1')
  assert.equal(short.castle, 'k')
  assert.equal(long.castle, 'q')
  const attacked = after(p, 'b8f8')
  assert.equal(resolvePremove(attacked, 'w', short), undefined)
  resolved(attacked, long)
  const safe = after(p, 'b8b7')
  resolved(safe, short)
  assert.equal(resolvePremove(safe, 'w', { ...short, castle: 'q' }), undefined)
  assert.equal(resolvePremove(safe, 'w', { ...short, castle: undefined }), undefined)
})

test('Chess960 queues king-to-rook swaps without duplicate king steps or phantom captures', () => {
  for (const [id, text, castle] of [[3, 'f8g8', 'k'], [74, 'd8c8', 'q']] as const) {
    const p = initial('plain', false, 8, id)
    const options = premoveOptions(p, 'b').filter((m) => name(p, m) === text)
    assert.equal(options.length, 1)
    assert.equal(options[0].castle, castle)
    const q = after(p, 'a2a3')
    const actual = resolved(q, options[0])
    assert.equal(capturedPiece(q, actual), null)
    const r = play(q, actual)
    assert.equal(r.board[actual.to], 'k')
    assert.equal(r.board[actual.from], 'r')
  }
  // If the rook gets taken, a normal king capture can have the very same
  // coordinates. The queued castle must cancel instead of playing it.
  const p = position('Kf1 Rg1 ka8 rg8', 8, 'plain', 3)
  const queued = queue(p, 'f1g1')
  const q = after(p, 'g8g1')
  assert.equal(find(q, legalMoves(q), 'f1g1').castle, undefined)
  assert.equal(resolvePremove(q, 'w', queued), undefined)
})

test('a new check, a captured mover, or an expired right cancels the pending action', () => {
  const p = position('Ka1 Rb2 kf6 rc6', 6, 'once')
  const queued = queue(p, 'b2d3')
  assert.equal(resolvePremove(after(p, 'c6a6'), 'w', queued), undefined)
  const captured = position('Ka1 Rb2 kf6 rb6', 6, 'once')
  assert.equal(resolvePremove(after(captured, 'b6b2'), 'w', queued), undefined)
  const q = after(p, 'f6e6')
  resolved(q, queued)
  assert.equal(resolvePremove({ ...q, rights: { w: false, b: true } }, 'w', queued), undefined)
})

test('all terminal reasons cancel the queue, even when legal moves still exist', () => {
  for (const [units, reply, result] of [
    ['Ka1 kc3 qc2', 'c2b2', 'mate'],
    ['Ka1 kc2 qd3', 'd3b3', 'stalemate'],
    ['Ka1 kc3 bc2 Ra4', 'c2a4', 'material'],
  ] as const) {
    const p = position(units)
    const queued = queue(p, 'a1b1')
    const q = after(p, reply)
    assert.equal(outcome(q), result)
    assert.equal(resolvePremove(q, 'w', queued), undefined)
  }
  const p = initial('plain', false, 8)
  const queued = queue(p, 'e7e5')
  const q = after(p, 'g1f3')
  resolved(q, queued)
  const key = q.history.at(-1)!
  for (const state of [{ ...q, halfmove: 60 }, { ...q, history: [...q.history, key, key] }]) {
    assert.ok(outcome(state))
    assert.ok(legalMoves(state).some((m) => name(state, m) === 'e7e5'))
    assert.equal(resolvePremove(state, 'b', queued), undefined)
  }
})

test('resolution returns only a canonical legal move and preserves both inputs', () => {
  const p = initial('once', false, 8)
  const original = queue(p, 'a7a6')
  const queued = { ...original, untrusted: true }
  const q = after(p, 'e2e4')
  const before = structuredClone(q)
  assert.deepEqual(resolved(q, queued), original)
  assert.deepEqual(queued, { ...original, untrusted: true })
  for (const invalid of [
    { ...original, to: -1 },
    { ...original, from: 64 },
    { ...original, jump: true },
    { ...original, promotion: 'Q' as const },
    { ...original, castle: 'q' as const },
  ]) assert.equal(resolvePremove(q, 'b', invalid), undefined)
  assert.deepEqual(q, before)
})
