import assert from 'node:assert/strict'
import test, { type TestContext } from 'node:test'
import {
  append,
  defaults,
  findMove,
  puzzleSession,
  read,
  restore,
  save,
  session,
  shareLink,
  store,
} from '../src/session.ts'
import { outcome } from '../src/engine.ts'
import { puzzles } from '../src/puzzles.ts'
import { maxPlies } from '../src/replay.ts'

function storage(t: TestContext, blocked = false) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  const data = new Map<string, string>()
  const stub = {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => data.set(key, value),
  }
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    get() {
      if (blocked) throw new Error('Storage access denied')
      return stub
    },
  })
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, 'localStorage', previous)
    else Reflect.deleteProperty(globalThis, 'localStorage')
  })
  return data
}

test('a saved game reconstructs moves, notation, positions, rights and options', (t) => {
  storage(t)
  const game = session('pawn', { opponent: 'local', human: 'b', level: 'hard' })
  for (const move of ['a2a3', 'b5b4', 'a3b4']) {
    append(game, findMove(game.positions.at(-1)!, move))
  }
  store('view', { theme: 'sage' })
  save(game)
  const restored = restore()
  assert.deepEqual(restored, game)
  assert.ok(restored.positions.at(-1)!.rights.b)
  assert.deepEqual(read('view'), { theme: 'sage' })
  append(restored, findMove(restored.positions.at(-1)!, 'f6e4'))
  assert.deepEqual(restore(), game)
})

test('v1 saves stay on the old rules across restore, continuation and save', (t) => {
  storage(t)
  store('game', { ...defaults, hash: '#1o.Ny' })
  const game = restore()
  const position = game.positions.at(-1)!
  assert.equal(position.legacy, true)
  assert.throws(() => findMove(position, 'b5b3'))
  append(game, findMove(position, 'a5a4'))
  save(game)
  assert.equal(read('game')?.hash, '#1o.NyDk')
  assert.deepEqual(restore(), game)
})

test('v4 saves restore the en passant window and the capture that uses it', (t) => {
  storage(t)
  const game = session('pawn', defaults)
  for (const move of ['a2a3', 'b5b3']) append(game, findMove(game.positions.at(-1)!, move))
  save(game)
  const hash = read('game')?.hash
  assert.ok(typeof hash === 'string' && hash.startsWith('#4p6s.'))
  const restored = restore()
  assert.deepEqual(restored, game)
  append(restored, findMove(restored.positions.at(-1)!, 'a3b4'))
  assert.ok(restored.positions.at(-1)!.rights.b)
  save(restored)
  assert.deepEqual(restore(), restored)
})

test('larger boards keep their size, en passant window and earned jump on reload', (t) => {
  storage(t)
  const lines = [
    [7, 'a2a4 b6b4', 'a4b5', 'g7f5'],
    [8, 'a2a4 h7h6 a4a5 b7b5', 'a5b6', 'h8g6'],
  ] as const
  for (const [size, line, capture, jump] of lines) {
    const game = session('pawn', defaults, [], false, size)
    for (const move of line.split(' ')) append(game, findMove(game.positions.at(-1)!, move))
    save(game)
    const hash = read('game')?.hash
    assert.ok(typeof hash === 'string' && hash.startsWith(`#4p${size}s.`))
    const restored = restore()
    assert.deepEqual(restored, game)
    append(restored, findMove(restored.positions.at(-1)!, capture))
    save(restored)
    const afterCapture = restore()
    assert.deepEqual(afterCapture, restored)
    const move = findMove(afterCapture.positions.at(-1)!, jump)
    assert.ok(move.jump)
    append(afterCapture, move)
    save(afterCapture)
    assert.deepEqual(restore(), afterCapture)
  }
})

test('resignation is restored only for the player on move', (t) => {
  storage(t)
  const game = session('plain', defaults)
  game.resigned = 'w'
  save(game)
  assert.deepEqual(restore(), game)
  game.resigned = 'b'
  save(game)
  assert.deepEqual(restore(), session('plain', defaults))
})

test('missing, corrupt and invalid saved games fall back to a fresh default game', (t) => {
  const data = storage(t)
  const fresh = session('once', defaults)
  assert.deepEqual(restore(), fresh)
  data.set('knight-v1-game', '{broken')
  assert.deepEqual(restore(), fresh)
  save(session('plain', defaults))
  const valid = read('game')
  for (const bad of [
    null,
    {},
    23,
    { ...valid, hash: '#1n.AA' },
    { ...valid, hash: 42 },
    { ...valid, human: 'x' },
    { ...valid, level: 'unknown' },
    { ...valid, opponent: 'other' },
    { ...valid, level: ['hard'] },
    { ...valid, hash: 'x'.repeat(8193) },
  ]) {
    data.set('knight-v1-game', JSON.stringify(bad))
    assert.deepEqual(restore(), fresh)
  }
})

test('local save data excludes unknown fields and never accesses room keys', (t) => {
  const data = storage(t)
  data.set('knight-v1-seat-example', '"private"')
  store('seat-example', { theme: 'sage' })
  assert.equal(read('seat-example'), null)
  assert.equal(data.get('knight-v1-seat-example'), '"private"')
  store('view', { theme: 'sage', sound: false, token: 'unused' })
  assert.deepEqual(read('view'), { theme: 'sage', sound: false })
  assert.ok(!data.get('knight-v1-view')?.includes('unused'))
  for (const theme of ['grove', 'sage', 'clay', 'violet']) {
    assert.ok(store('view', { theme, compact: true }))
    assert.deepEqual(read('view'), { theme, compact: true })
  }
  assert.equal(store('view', { compact: 'true' }), false)
  data.set('knight-v1-view', '["clay"]')
  assert.equal(read('view'), null)
  data.set('knight-v1-solved-2', '"yes"')
  assert.equal(read('solved-2'), null)
  store('solved-2', true)
  assert.equal(read('solved-2'), true)
})

test('shared game links omit query strings, user info and previous room fragments', () => {
  const page = new URL('https://example@game.test/app/?tracking=123#room=old')
  assert.equal(shareLink(page, '#2o.'), 'https://game.test/app/#2o.')
  assert.equal(shareLink(new URL('file:///private/game.html'), '#1n.'), '#1n.')
})

test('blocked storage does not interrupt play or startup', (t) => {
  storage(t, true)
  const game = session('once', defaults)
  append(game, findMove(game.positions[0], 'a1b3'))
  assert.doesNotThrow(() => save(game))
  assert.equal(save(game), false)
  assert.equal(store('solved-0', true), false)
  assert.equal(read('game'), null)
  assert.deepEqual(restore(), session('once', defaults))
  assert.equal(game.moves.length, 1)
})

test('quota failures are observable and preserve the earlier save until a successful retry', (t) => {
  const data = storage(t)
  const game = session('plain', defaults, [], false, 8, 3)
  assert.equal(save(game), true)
  const first = data.get('knight-v1-game')
  append(game, findMove(game.positions[0], 'f1g1'))
  const write = localStorage.setItem
  localStorage.setItem = () => { throw new DOMException('Full', 'QuotaExceededError') }
  assert.equal(save(game), false)
  assert.equal(store('view', { coords: false }), false)
  assert.equal(data.get('knight-v1-game'), first)
  assert.deepEqual(restore().moves, [])
  localStorage.setItem = write
  assert.equal(save(game), true)
  assert.deepEqual(restore(), game)
})

test('a game beyond the replay limit leaves the last restorable save intact', (t) => {
  storage(t)
  const game = session('plain', defaults)
  assert.equal(save(game), true)
  const tooLong = { ...game, moves: Array(maxPlies + 1).fill(findMove(game.positions[0], 'a2a3')) }
  assert.equal(save(tooLong), false)
  assert.deepEqual(restore(), game)
})

test('stale resignation data cannot supersede a board result after reload', (t) => {
  storage(t)
  for (const line of [
    'e2e3 d5d4 a1b3 c6f3',
    'a2a3 a5a4 a1a2 a6a5 a2a1 a5a6 a1a2 a6a5 a2a1 a5a6',
  ]) {
    const game = session(line.startsWith('e') ? 'once' : 'plain', defaults, [], false, 6, 'old')
    for (const step of line.split(' ')) append(game, findMove(game.positions.at(-1)!, step))
    const last = game.positions.at(-1)!
    assert.ok(outcome(last))
    assert.equal(save({ ...game, resigned: last.turn }), true)
    assert.deepEqual(restore(), game)
  }
})

test('malformed settings keep only valid named preferences and reject inherited fields', (t) => {
  const data = storage(t)
  data.set('knight-v1-view', JSON.stringify({ theme: 'unknown', coords: 'no', hints: false, motion: true }))
  assert.deepEqual(read('view'), { hints: false, motion: true })
  const prefs = Object.create({ theme: 'sage', sound: true })
  prefs.coords = false
  assert.equal(store('view', prefs), true)
  assert.deepEqual(read('view'), { coords: false })
  assert.equal(store('view', { theme: false, motion: 'no' }), false)
  assert.deepEqual(read('view'), { coords: false })
})

test('puzzle sessions use their historic rules and leave the active game untouched', (t) => {
  storage(t)
  const active = session('plain', defaults, [], false, 8, 959)
  save(active)
  for (const puzzle of puzzles) {
    const game = puzzleSession(puzzle.line)
    const p = game.positions.at(-1)!
    assert.equal(p.setup, 'old')
    assert.equal(game.human, p.turn)
    append(game, findMove(p, puzzle.solution))
    assert.equal(outcome(game.positions.at(-1)!), 'mate')
    assert.ok(game.labels.at(-1)?.endsWith('#'))
    assert.deepEqual(restore(), active)
  }
})
