import assert from 'node:assert/strict'
import test from 'node:test'
import {
  initial,
  legalMoves,
  outcome,
  play,
  square,
  type BoardSize,
  type Move,
  type Variant,
} from '../src/engine.ts'
import { decodeReplay, encodeReplay, maxPlies, replayFragment } from '../src/replay.ts'

function roundTrip(variant: Variant, line: string, legacy = false, size: BoardSize = 6) {
  let position = initial(variant, legacy, size, 'old')
  const moves: Move[] = []
  for (const step of line.split(' ')) {
    const move = legalMoves(position).find(
      (m) => square(m.from, size) + square(m.to, size) + (m.promotion ?? '') === step,
    )
    assert.ok(move, `Expected a legal ${step} in ${line}`)
    position = play(position, move)
    moves.push(move)
  }
  const hash = encodeReplay(variant, moves, legacy, size, 'old')
  const extra = size === 6 ? 0 : 1 + moves.filter((m) => m.promotion).length
  assert.equal(hash.length, 4 + 2 * moves.length + extra)
  assert.deepEqual(decodeReplay(new URL('https://example.org/' + hash).hash), {
    variant,
    moves,
    legacy,
    size,
    setup: 'old',
  })
  return { hash, position }
}

test('v4 is the default and published v1–v3 fragments preserve the old rules', () => {
  for (const variant of ['once', 'plain', 'pawn'] as const) {
    for (const legacy of [false, true]) {
      assert.deepEqual(decodeReplay(encodeReplay(variant, [], legacy)), {
        variant,
        moves: [],
        legacy,
        size: 6,
        setup: legacy ? 'old' : 'standard',
      })
    }
  }
  assert.equal(encodeReplay('once', []), '#4o6s.')
  assert.equal(roundTrip('once', 'a2a3 a5a4').hash, '#2o.NyDk')
  assert.equal(roundTrip('once', 'a2a3 a5a4', true).hash, '#1o.NyDk')
  assert.equal(roundTrip('once', 'a1b3', true).hash, '#1o.lb')
})

test('v3 stores the board size and reconstructs jumps from both edge rooks', () => {
  const seven = roundTrip('once', 'g1f3 g7f5', false, 7)
  const eight = roundTrip('once', 'h1g3 h8g6', false, 8)
  assert.equal(seven.hash, '#3o7.whGT')
  assert.equal(eight.hash, '#3o8._uHW')
  for (const { hash, position } of [seven, eight]) {
    assert.deepEqual(position.rights, { w: false, b: false })
    assert.equal(decodeReplay(hash.replace('#3o', '#3n')), null)
    assert.equal(decodeReplay(hash + hash.slice(5, 7)), null)
  }
})

test('v3 preserves en passant, every promotion choice and the very next move', () => {
  const lines = [
    [7, 'a2a4 b6b4 a4b5 a6a5 b5b6 g6g5 b6a7', 'g5g4'],
    [8, 'h2h4 a7a6 h4h5 g7g5 h5g6 h7h6 g6g7 a6a5 g7h8', 'a5a4'],
  ] as const
  for (const [size, line, reply] of lines) {
    for (const piece of ['Q', 'R', 'B']) {
      const { hash } = roundTrip('plain', line + piece + ' ' + reply, false, size)
      assert.equal(hash.at(-3), piece)
      const missingPromotion = hash.slice(0, -3)
      assert.equal(decodeReplay(missingPromotion), null)
      assert.equal(decodeReplay(missingPromotion + 'K'), null)
    }
  }
})

test('v2 validates immediate en passant for either side and v1 rejects double steps', () => {
  for (const variant of ['once', 'plain', 'pawn'] as const) {
    const white = roundTrip(variant, 'a2a3 b5b3 a3b4')
    assert.equal(white.position.board[19], null) // b3
    assert.equal(white.position.board[13], 'P') // b4
    const black = roundTrip(variant, 'f2f3 b5b4 a2a4 b4a3')
    assert.equal(black.position.board[12], null) // a4
    assert.equal(black.position.board[18], 'p') // a3
    assert.equal(decodeReplay(white.hash.replace('#2', '#1')), null)
    assert.equal(decodeReplay(black.hash.replace('#2', '#1')), null)
    const delayed = roundTrip(variant, 'a2a3 b5b3 f2f3 f5f4')
    assert.equal(decodeReplay(delayed.hash + white.hash.slice(-2)), null)
  }
})

test('jump rights must exist in the selected variant and at the indicated ply', () => {
  const { hash } = roundTrip('once', 'a1b3 a6b4')
  assert.equal(decodeReplay(hash.replace('#2o.', '#2n.')), null)
  assert.equal(decodeReplay(hash.replace('#2o.', '#2p.')), null)
  const secondJump = roundTrip('once', 'f1e3').hash.slice(4)
  assert.equal(decodeReplay(hash + secondJump), null)
  roundTrip('pawn', 'a2a3 b5b4 a3b4 f6e4')
})

test('all promotion choices are distinct on either edge', () => {
  for (const line of ['a2a3 b5b4 a3b4 a5a4 b4b5 f5f4 b5a6', 'b2b3 a5a4 a2a3 a4b3 f2f3 b3b2 f3f4 b2a1']) {
    const hashes = ['Q', 'R', 'B'].map((piece) => roundTrip('plain', line + piece).hash)
    assert.equal(new Set(hashes).size, 3)
  }
})

test('a replay can end at mate or an automatic draw but cannot continue', () => {
  const mate = roundTrip('once', 'e2e3 d5d4 a1b3 c6f3')
  assert.equal(outcome(mate.position), 'mate')
  assert.equal(decodeReplay(mate.hash + 'Ny'), null)
  const draw = roundTrip('plain', 'a2a3 a5a4 a1a2 a6a5 a2a1 a5a6 a1a2 a6a5 a2a1 a5a6')
  assert.equal(outcome(draw.position), 'repetition')
  const extra = legalMoves(draw.position)[0]!
  assert.equal(decodeReplay(draw.hash + encodeReplay('plain', [extra], false, 6, 'old').slice(4)), null)
})

test('bad versions, variants, encodings, impossible moves and oversized links fail closed', () => {
  for (const hash of [
    '',
    '#3o.',
    '#3o6.',
    '#3o9.',
    '#3o7.__',
    '#3o8._',
    '#3o8._uQ',
    '#1o7.',
    '#2o8.',
    '#4o8.',
    '#4o7r123.',
    '#4o8r960.',
    '#4o8r1.',
    '#4o8rNaN.',
    '#4o8r-01.',
    '#4o8r01 .',
    '#2x.',
    '#1x.',
    '1o.Ny',
    '#1o.N',
    '#1o.Ny\n ',
    '#1o.%2F4',
    '#1o.//',
    '#1o.__',
    '#1o.AA',
    '#1o.NyNy',
    '#1o.' + 'Ny'.repeat(1025),
  ]) {
    assert.equal(decodeReplay(hash), null)
  }
  const move = legalMoves(initial())[0]!
  assert.equal(encodeReplay('once', Array(1024).fill(move)).length, 2054)
  assert.throws(() => encodeReplay('once', Array(1025).fill(move)), RangeError)
  assert.throws(() => encodeReplay('once', [], true, 8), RangeError)
})

test('pasted codes and web links keep only the exact replay fragment across versions', () => {
  for (const hash of ['#1o.Ny', '#2p.', '#3o8._u', '#4n7s.', '#4o8r959.']) {
    for (const prefix of ['', 'https://example.test/play/?from=archive', 'http://[::1]:3000/']) {
      const fragment = replayFragment(' \t' + prefix + hash + '\r\n')
      assert.equal(fragment, hash)
      assert.ok(decodeReplay(fragment))
    }
  }
  // A syntactically valid transport still passes through the game engine.
  assert.equal(decodeReplay(replayFragment('#4o8s.AA')!), null)
})

test('pasting unrelated or unsafe text never silently recovers a trailing game', () => {
  for (const value of [
    'extra text #1o.Ny',
    'https://example.test/',
    'https:///path/#1o.Ny',
    'https://player@example.test/#1o.Ny',
    'https://host.test:99999/#1o.Ny',
    'https://examp\u202ele.test/#1o.Ny',
    'https://example.test/\n#1o.Ny',
    'https://example.test\\play#1o.Ny',
    'file:///play/#1o.Ny',
    'data:text/plain,#1o.Ny',
    'javascript:void(0)#1o.Ny',
    'https://example.test/#1o.Ny#2o.Ny',
    '#1o.Ny\u0000',
    '#1o.Ny\u200b',
    '#1o.Ny\n#1o.Ny',
    '#room=abc',
  ]) assert.equal(replayFragment(value), null)
  for (const value of [null, {}, [], 0, true]) {
    assert.equal(replayFragment(value as string), null)
    assert.equal(decodeReplay(value as string), null)
  }
})

test('transport bounds cover 1,024 turns and at most one promotion per starting pawn', () => {
  const link = 'https://example.test/'.padEnd(4096 - '#1o.Ny'.length, 'a') + '#1o.Ny'
  assert.equal(replayFragment(link), '#1o.Ny')
  assert.equal(replayFragment(' ' + link), null)
  for (const [prefix, extra] of [['#1o.', 0], ['#4o6s.', 0], ['#3o7.', 14], ['#4o8r959.', 16]] as const) {
    const boundary = prefix + 'A'.repeat(2 * maxPlies + extra)
    assert.equal(replayFragment(boundary), boundary)
    assert.equal(replayFragment(boundary + 'AA'), null)
    assert.equal(decodeReplay(boundary + 'AA'), null)
  }
  assert.equal(replayFragment('#4o6s.A'), null)
})

test('every Chess960 seed survives sharing and a non-960 board rejects it', () => {
  for (let setup = 0; setup < 960; setup++) {
    const hash = encodeReplay('once', [], false, 8, setup)
    assert.equal(decodeReplay(hash)?.setup, setup)
  }
  assert.throws(() => encodeReplay('plain', [], false, 7, 12), RangeError)
  assert.throws(() => encodeReplay('plain', [], false, 8, 960), RangeError)
})
test('v4 keeps real knights, castling and jump recaptures distinct', () => {
  for (const [size, setup, line] of [
    [8, 518, 'g1f3 g8f6 g2g3 g7g6 f1g2 f8g7 e1h1'],
    [8, 'standard', 'g1f3 g8f6 g2g3 g7g6 f1g2 f8g7 e1g1'],
    [6, 'standard', 'b2b3 c5c4 f2f3 c4b3 a1b3'],
    [7, 'standard', 'f1e3'],
  ] as const) {
    let p = initial('once', false, size, setup)
    const moves: Move[] = []
    for (const code of line.split(' ')) {
      const m = legalMoves(p).find((m) => square(m.from, size) + square(m.to, size) === code)
      assert.ok(m, code)
      moves.push(m)
      p = play(p, m)
    }
    const hash = encodeReplay('once', moves, false, size, setup)
    assert.deepEqual(decodeReplay(hash), { variant: 'once', legacy: false, size, setup, moves })
    if (size === 6) assert.equal(decodeReplay(hash.replace('#4o6s.', '#2o.')), null)
  }
})

test('v4 validates a knight promotion and the subsequent move on both larger boards', () => {
  for (const [size, line] of [
    [7, 'a2a4 b6b4 a4b5 a6a5 b5b6 g6g5 b6a7N g5g4'],
    [8, 'h2h4 a7a6 h4h5 g7g5 h5g6 h7h6 g6g7 a6a5 g7h8N a5a4'],
  ] as const) {
    let p = initial('plain', false, size)
    const moves: Move[] = []
    for (const step of line.split(' ')) {
      const m = legalMoves(p).find(
        (candidate) =>
          square(candidate.from, size) + square(candidate.to, size) + (candidate.promotion ?? '') === step,
      )
      assert.ok(m, step)
      p = play(p, m)
      moves.push(m)
    }
    const hash = encodeReplay('plain', moves, false, size)
    assert.equal(hash.at(-3), 'N')
    assert.deepEqual(decodeReplay(hash)?.moves, moves)
    assert.equal(decodeReplay(hash.slice(0, -3) + 'K' + hash.slice(-2)), null)
    assert.equal(decodeReplay(hash.replace('#4n' + size + 's.', '#3n' + size + '.')), null)
  }
})

test('a runtime option mismatch cannot create an unplayable replay header', () => {
  assert.throws(() => encodeReplay('unsupported' as Variant, []), RangeError)
  assert.throws(() => encodeReplay('once', [], false, 9 as BoardSize), RangeError)
  assert.throws(() => encodeReplay('plain', [], 'false' as unknown as boolean), RangeError)
})
