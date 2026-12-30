import assert from 'node:assert/strict'
import test from 'node:test'
import { act, createMatch, joinMatch, restoreMatch, tick, view, type Match } from '../server/match.ts'
import { initial, legalMoves, square, type Move } from '../src/engine.ts'
import { RoomError, type Action, type GameOptions } from '../src/protocol.ts'
import { decodeReplay } from '../src/replay.ts'
import { roomView } from '../src/room-view.ts'

const host = 'hashed-host-seat'
const guest = 'hashed-guest-seat'
const visitor = 'unseated'
const defaults: GameOptions = { variant: 'once', size: 6, color: 'w', clock: 'none' }

function waiting(options: Partial<GameOptions> = {}) {
  return createMatch('room', host, { ...defaults, ...options }, 100)
}

function game(options: Partial<GameOptions> = {}) {
  return joinMatch(waiting(options), guest, 200)
}

function error(status: number) {
  return (e: unknown) => e instanceof RoomError && e.status === status && !!e.message
}

function submit(m: Match, player: string, action: Action, now = m.asOf + 1): Match {
  const before = structuredClone(m)
  const next = act(m, player, m.rev, action, now)
  assert.deepEqual(m, before)
  assert.equal(next.rev, m.rev + 1)
  assert.deepEqual(JSON.parse(JSON.stringify(next)), next)
  return next
}

function find(m: Match, coords: string): Move {
  const move = legalMoves(m.position).find(
    (a) => square(a.from, m.size) + square(a.to, m.size) + (a.promotion ?? '') === coords,
  )
  assert.ok(move, 'Expected legal ' + coords)
  return move
}

function line(m: Match, text: string) {
  for (const coord of text.split(' ')) {
    const player = m.players[m.position.turn]!
    m = submit(m, player, { type: 'move', move: find(m, coord) })
  }
  return m
}

test('room creation checks all game settings without trusting JSON types', () => {
  for (const change of [
    { arbitrary: true },
    { size: 9 },
    { size: '8' },
    { size: null },
    { variant: 'unknown' },
    { variant: ['once'] },
    { color: 'black' },
    { color: undefined },
    { clock: '0+0' },
    { clock: '61+0' },
    { clock: '10+31' },
    { clock: '03+2' },
    { clock: '3+2 ' },
    { clock: { start: 180_000, increment: 2_000 } },
    { clock: '3+2', increment: 30 },
    { clock: 'constructor' },
    { clock: '__proto__' },
    { clock: ['3+2'] },
    { setup: '960' },
    { setup: '960', size: 7 },
    { setup: 'old', size: 8 },
    { setup: 518, size: 8 },
    { setup: undefined },
  ]) {
    assert.throws(() => waiting(change as Partial<GameOptions>), error(400))
  }
  assert.throws(() => createMatch('room', host, null as unknown as GameOptions, 100), error(400))
  assert.throws(() => createMatch('', host, defaults, 100), error(400))
  assert.throws(() => createMatch('room', '', defaults, 100), error(403))
  assert.throws(() => createMatch('room', host, defaults, NaN), error(400))
  const m = game({ color: 'random' })
  assert.ok(m.host === 'w' || m.host === 'b')
  assert.equal(m.players[m.host], host)
  assert.notEqual(view(m, host, 200).side, view(m, guest, 200).side)
})

test('waiting rooms reserve the selected colour until a different seat joins exactly once', () => {
  const w = waiting({ color: 'b', size: 7, variant: 'pawn', clock: '10+0' })
  const saved = structuredClone(w)
  assert.equal(w.phase, 'waiting')
  assert.equal(view(w, host, 200).side, 'b')
  assert.equal(view(w, visitor, 200).side, null)
  assert.equal(joinMatch(w, host, 300), w)
  assert.equal(tick(w, 9_000_000), w)
  assert.deepEqual(view(w, host, 9_000_000).remaining, { w: 600_000, b: 600_000 })
  assert.throws(() => joinMatch(w, '', 300), error(403))
  assert.throws(() => act(w, host, w.rev, { type: 'resign' }, 400), error(409))
  const m = joinMatch(w, guest, 9_000_000)
  assert.deepEqual(w, saved)
  assert.equal(m.phase, 'playing')
  assert.equal(m.rev, w.rev + 1)
  assert.equal(m.round, 1)
  assert.equal(m.position.turn, 'w')
  assert.equal(view(m, guest, m.asOf).side, 'w')
  assert.equal(m.setup, 'standard')
  assert.equal(decodeReplay(view(m, guest, m.asOf).hash)?.setup, 'standard')
  assert.equal(joinMatch(m, guest, m.asOf), m)
  assert.equal(joinMatch(m, host, m.asOf), m)
  assert.throws(() => joinMatch(m, visitor, m.asOf), error(409))
  assert.throws(() => act(m, host, m.rev, { type: 'cancel' }, m.asOf), error(409))
})

test('only the host can cancel an unfilled room and cancellation closes the invitation', () => {
  const w = waiting()
  assert.throws(() => act(w, visitor, w.rev, { type: 'cancel' }, 150), error(403))
  const closed = submit(w, host, { type: 'cancel' })
  assert.equal(view(closed, visitor, 200).phase, 'cancelled')
  assert.throws(() => joinMatch(closed, guest, 201), error(410))
  assert.throws(() => act(closed, host, closed.rev, { type: 'rematch' }, 201), error(409))
  assert.throws(() => act(closed, host, closed.rev, { type: 'cancel' }, 201), error(409))
})

test('views expose neither seat digest and public visitors cannot see play, time or offers', () => {
  const moved = line(game({ variant: 'pawn', clock: '5+0', size: 8 }), 'h2h4')
  const m = submit(moved, guest, { type: 'draw' }, 300)
  const privateView = view(m, host, 301)
  assert.equal(privateView.turn, 'b')
  assert.equal(privateView.drawOffer, 'b')
  assert.deepEqual(decodeReplay(privateView.hash)?.moves, m.moves)
  assert.equal(view(m, guest, 301).hash, privateView.hash)
  privateView.remaining.b = 0
  assert.notEqual(m.remaining.b, 0)
  for (const token of [guest, host, visitor, '']) {
    const text = JSON.stringify(view(m, token, 302))
    assert.ok(!text.includes(host))
    assert.ok(!text.includes(guest))
    assert.ok(!text.includes('"players"'))
    assert.ok(!text.includes('"position"'))
  }
  const publicView = view(m, visitor, 302)
  assert.equal(publicView.hash, '')
  assert.equal(publicView.side, null)
  assert.equal(publicView.phase, 'playing')
  assert.equal(publicView.host, 'w')
  assert.equal(publicView.size, 8)
  assert.equal(publicView.variant, 'pawn')
  assert.equal(publicView.clock, '5+0')
  assert.equal(publicView.drawOffer, null)
  assert.equal(publicView.turn, 'w')
  assert.deepEqual(publicView.remaining, { w: 300_000, b: 300_000 })
  const ended = submit(m, host, { type: 'resign' })
  assert.equal(view(ended, visitor, 302).result, null)
  assert.equal(view(ended, guest, 302).result?.winner, 'b')
})

test('unauthorized, stale, malformed and out-of-turn requests never change the game', () => {
  const m = game()
  const before = structuredClone(m)
  const action = { type: 'move', move: find(m, 'a1b3') } as const
  for (const token of [visitor, '', null]) {
    assert.throws(() => act(m, token as string, m.rev, action, 300), error(403))
  }
  assert.throws(() => act(m, guest, m.rev, action, 300), error(409))
  assert.throws(() => act(m, host, -1, action, 300), error(400))
  assert.throws(() => act(m, host, m.rev + 1, action, 300), error(409))
  for (const bad of [
    null,
    [],
    {},
    { type: 'grant' },
    { type: 'resign', side: 'b' },
    { type: 'move', move: action.move, result: 'mate' },
    {
      type: 'move',
      move: { ...action.move, arbitrary: 'do not persist', remaining: { w: 1_000 } },
    },
    { type: 'move', move: { ...action.move, jump: 1 } },
    { type: 'move', move: { ...action.move, to: 19.1 } },
    { type: 'move', move: { ...action.move, promotion: undefined } },
    { type: 'move' },
    { type: 'move', move: [] },
    { type: 'move', move: { from: 30, to: 19 } },
    { type: 'move', move: { from: 30, to: 19, jump: false } },
    { type: 'move', move: { ...action.move, from: '30' } },
    { type: 'move', move: { ...action.move, to: -2 } },
    { type: 'move', move: { ...action.move, promotion: 'Q' } },
  ]) {
    assert.throws(() => act(m, host, m.rev, bad as Action, 300), error(400))
  }
  assert.deepEqual(m, before)
  const mutable = { ...action.move }
  const next = submit(m, host, { type: 'move', move: mutable })
  mutable.from = -1
  assert.deepEqual(next.moves, [action.move])
  assert.deepEqual(next.position.rights, { w: false, b: true })
  assert.throws(() => act(next, host, m.rev, action, 400), error(409))
  assert.throws(() => act(next, guest, m.rev, { type: 'resign' }, 400), error(409))
  const reply = line(next, 'a6b4')
  assert.throws(
    () => act(reply, host, reply.rev, { type: 'move', move: find(m, 'f1e3') }, 400),
    error(400),
  )
})

test('the server adjudicates en passant, pawn rewards and promotions on all board sizes', () => {
  for (const [size, prefix, ep, jump] of [
    [6, 'a2a3 b5b3', 'a3b4', 'f6e4'],
    [7, 'a2a4 b6b4', 'a4b5', 'g7f5'],
    [8, 'a2a4 h7h6 a4a5 b7b5', 'a5b6', 'h8g6'],
  ] as const) {
    const after = line(game({ variant: 'pawn', size }), prefix + ' ' + ep)
    assert.equal(after.position.rights.b, true)
    const jumped = line(after, jump)
    assert.deepEqual(jumped.position.rights, { w: false, b: false })
    const replay = decodeReplay(view(jumped, guest, 500).hash)
    assert.equal(replay?.size, size)
    assert.deepEqual(replay?.moves, jumped.moves)
  }
  const m = line(game({ size: 8, variant: 'plain' }), 'h2h4 a7a6 h4h5 g7g5 h5g6 h7h6 g6g7 a6a5')
  const promotion = find(m, 'g7h8B')
  assert.throws(
    () =>
      act(
        m,
        host,
        m.rev,
        {
          type: 'move',
          move: { ...promotion, promotion: undefined },
        },
        250,
      ),
    error(400),
  )
  assert.equal(line(m, 'g7h8B').position.board[promotion.to], 'B')
})

test('a clock advances only on the active turn, settles draw actions and gives increments once', () => {
  const m = game({ clock: '3+2' })
  assert.equal(tick(m, 1_200), m)
  assert.deepEqual(view(m, host, 1_200).remaining, { w: 179_000, b: 180_000 })
  assert.deepEqual(view(m, guest, 1_200).remaining, view(m, host, 1_200).remaining)
  assert.deepEqual(m.remaining, { w: 180_000, b: 180_000 })
  const q = submit(m, host, { type: 'move', move: find(m, 'd2d4') }, 1_200)
  assert.deepEqual(q.remaining, { w: 181_000, b: 180_000 })
  const offered = submit(q, host, { type: 'draw' }, 2_200)
  assert.deepEqual(offered.remaining, { w: 181_000, b: 179_000 })
  const declined = submit(offered, guest, { type: 'decline' }, 3_200)
  assert.equal(declined.drawOffer, null)
  assert.deepEqual(declined.remaining, { w: 181_000, b: 178_000 })
  const r = submit(declined, guest, { type: 'move', move: find(declined, 'a5a4') }, 4_200)
  assert.deepEqual(r.remaining, { w: 181_000, b: 179_000 })
  assert.deepEqual(view(r, host, 4_500).remaining, { w: 180_700, b: 179_000 })
  assert.deepEqual(view(r, guest, 1_000).remaining, r.remaining)
  assert.equal(view(r, guest, 1_000).asOf, r.asOf)
})

test('a custom clock starts on join, survives storage, and resets on rematch', () => {
  const pending = waiting({ clock: '7+8', color: 'b' })
  const start = 9_000_000
  const full = { w: 420_000, b: 420_000 }
  assert.deepEqual(view(pending, host, start).remaining, full)
  const joined = joinMatch(pending, guest, start)
  assert.deepEqual(joined.remaining, full)
  const moved = submit(joined, guest, { type: 'move', move: find(joined, 'd2d4') }, start + 2_500)
  assert.deepEqual(moved.remaining, { w: 425_500, b: 420_000 })
  const saved = restoreMatch(JSON.parse(JSON.stringify(moved)))
  assert.deepEqual(view(saved, host, start + 5_000).remaining, { w: 425_500, b: 417_500 })
  assert.deepEqual(view(saved, visitor, start + 5_000).remaining, full)
  const flagged = tick(saved, moved.asOf + 420_000)
  assert.deepEqual(flagged.result, { winner: 'w', reason: 'timeout' })
  const offered = submit(flagged, host, { type: 'rematch' })
  const again = submit(offered, guest, { type: 'rematch' }, offered.asOf + 10_000)
  assert.equal(again.clock, '7+8')
  assert.deepEqual(again.remaining, full)
  assert.deepEqual(view(again, host, again.asOf + 1_000).remaining, { w: 419_000, b: 420_000 })
})

test('invitation, join and stored clocks must be valid and the game cannot switch clocks', () => {
  const id = '2'.repeat(32)
  const options = { ...defaults, clock: '60+30' } as const
  const pending = createMatch(id, host, options, 100)
  const create = { type: 'create', token: host, options } as const
  const invitation = view(pending, host, 100)
  assert.deepEqual(roomView(invitation, create), invitation)
  assert.throws(() => roomView({ ...invitation, clock: '60+29' }, create), error(502))
  const read = { type: 'read', id, token: guest } as const
  const preview = roomView(view(pending, guest, 150), read)
  assert.equal(preview.clock, '60+30')
  const join = { type: 'join', id, token: guest } as const
  const playing = joinMatch(pending, guest, 200)
  const joined = view(playing, guest, 200)
  assert.deepEqual(roomView(joined, join, preview), joined)
  assert.throws(() => roomView({ ...joined, clock: '60+29' }, join, preview), error(502))
  const different = joinMatch(createMatch(id, host, { ...options, variant: 'pawn' }, 100), guest, 200)
  assert.throws(() => roomView(view(different, guest, 200), join, preview), error(502))
  assert.throws(() => roomView({ ...joined, host: 'b' }, join, preview), error(502))
  assert.throws(() => roomView({ ...joined, clock: '60+29' }, read, joined), error(502))
  for (const clock of ['61+30', '60+31', '60+030', '60+30\n', '__proto__', ['60+30']]) {
    assert.throws(() => roomView({ ...joined, clock }, read), error(502))
    assert.throws(() => restoreMatch({ ...playing, clock } as Match), /Inconsistent stored game/)
  }
})

test('fresh clocks and same-revision samples cannot refund or transfer time', () => {
  const id = '2'.repeat(32)
  const read = { type: 'read', id, token: guest } as const
  const pending = { ...waiting({ clock: '1+2' }), id }
  const joined = joinMatch(pending, guest, 200)
  const moved = submit(joined, host, { type: 'move', move: find(joined, 'a2a3') }, 350)
  const first = view(moved, guest, 400)
  const poll = view(moved, guest, 700)
  assert.deepEqual(roomView(poll, read, first), poll)
  assert.equal(poll.remaining.w, 61_850)
  for (const remaining of [
    first.remaining,
    { ...poll.remaining, w: poll.remaining.w - 1 },
    { ...poll.remaining, b: poll.remaining.b - 1 },
  ]) assert.throws(() => roomView({ ...poll, remaining }, read, first), error(502))

  const preview = view(moved, visitor, 900)
  assert.throws(() => roomView({ ...preview, remaining: poll.remaining }, read), error(502))
  for (const [match, remaining] of [
    [pending, { w: 59_999, b: 60_000 }],
    [joined, { w: 60_001, b: 60_000 }],
    [moved, { w: 62_001, b: 60_000 }],
    [moved, { w: 61_850, b: 0 }],
    [game(), { w: 1, b: 0 }],
  ] as const) {
    assert.throws(() => restoreMatch({ ...match, remaining }), /Inconsistent stored game/)
  }
})

test('a rematch request cannot reopen the finished round or rewrite its result', () => {
  const id = '2'.repeat(32)
  const read = { type: 'read', id, token: guest } as const
  const playing = { ...game({ clock: '3+2' }), id }
  const ended = submit(playing, guest, { type: 'resign' }, 500)
  const offered = submit(ended, host, { type: 'rematch' }, 800)
  const previous = view(ended, guest, 650)
  const proposal = view(offered, guest, 800)
  assert.deepEqual(roomView(proposal, read, previous), proposal)
  assert.throws(() => roomView({ ...proposal, rev: proposal.rev + 1, rematch: 'b' }, read, proposal), error(502))
  for (const change of [
    { phase: 'playing', rematch: null, result: null },
    { result: { reason: 'resign', winner: 'b' } },
    { remaining: playing.remaining },
  ]) assert.throws(() => roomView({ ...proposal, ...change }, read, previous), error(502))
  const accepted = submit(offered, guest, { type: 'rematch' }, 900)
  const next = view(accepted, guest, 1_000)
  assert.deepEqual(roomView(next, read, proposal), next)
})

test('flag fall against a bare king draws and the client verifies the timeout position', () => {
  const start = game({ variant: 'plain', clock: '3+2' })
  const position = line(start, [
    'a2a3 a5a4 f2f4 b6a5 f4e5 d6e5 f1f5 e5d6 f5d5 d6d5',
    'c2c3 a6b6 b1c2 a5b4 a3b4 d5c4 c2a4 c6e4 a4b5 b6b5',
    'b4c5 e4d3 e2d3 c4d3 b2b4 e6b3 c1c2 d3c4 c2b3 c4b3',
    'a1b1 b3a4 d1c2 f6f1 c5c6Q f1e1 b1e1 a4a3 c6b5 a3a2',
  ].join(' '))
  assert.equal(position.position.turn, 'w')
  assert.deepEqual(position.position.board.filter(p => p && /[a-z]/.test(p)), ['k'])
  const now = position.asOf + position.remaining.w
  const expired = tick(position, now)
  assert.deepEqual(expired.result, { reason: 'timeout', winner: null })
  const id = '1'.repeat(32)
  const request = { type: 'read', id, token: guest } as const
  const prior = view({ ...position, id }, guest, now - 1)
  const final = view({ ...expired, id }, guest, now)
  assert.deepEqual(roomView(final, request, prior), final)
  assert.deepEqual(roomView(final, request), final)
  assert.throws(() => roomView({ ...final, hash: '#4n6s.' }, request), error(502))
  assert.throws(() => roomView({ ...final, clock: 'none' }, request), error(502))
})

test('the server flags at the exact deadline before moves, draw acceptance or increments', () => {
  const started = game({ clock: '3+2' })
  const m = submit(started, guest, { type: 'draw' }, 300)
  const deadline = 180_200
  assert.equal(tick(m, deadline - 1), m)
  assert.equal(view(m, guest, deadline - 1).remaining.w, 1)
  const ended = tick(m, deadline)
  assert.equal(ended.rev, m.rev + 1)
  assert.equal(ended.phase, 'finished')
  assert.deepEqual(ended.result, { reason: 'timeout', winner: 'b' })
  assert.deepEqual(ended.remaining, { w: 0, b: 180_000 })
  assert.equal(ended.drawOffer, null)
  assert.equal(tick(ended, deadline + 500_000), ended)
  assert.deepEqual(view(m, guest, deadline).result, ended.result)
  const action = { type: 'move', move: find(m, 'd2d3') } as const
  assert.deepEqual(act(m, host, m.rev, action, deadline), ended)
  assert.deepEqual(act(m, host, m.rev, { type: 'draw' }, deadline), ended)
  const saved = submit(m, host, action, deadline - 1)
  assert.equal(saved.remaining.w, 2_001)
  assert.equal(saved.phase, 'playing')
  assert.deepEqual(tick(saved, deadline + 180_000).result, { reason: 'timeout', winner: 'w' })
  const untimed = game()
  assert.equal(tick(untimed, 1_000_000_000), untimed)
})

test('an offer survives the offerer’s move, expires on the reply and requires mutual consent', () => {
  const m = game()
  const offered = submit(m, host, { type: 'draw' })
  assert.throws(() => act(offered, host, offered.rev, { type: 'draw' }, 300), error(409))
  assert.throws(() => act(offered, host, offered.rev, { type: 'decline' }, 300), error(409))
  const moved = line(offered, 'c2c3')
  assert.equal(moved.drawOffer, 'w')
  assert.equal(line(moved, 'a5a4').drawOffer, null)
  const ended = submit(moved, guest, { type: 'draw' })
  assert.equal(ended.phase, 'finished')
  assert.equal(ended.drawOffer, null)
  assert.deepEqual(ended.result, { winner: null, reason: 'agreement' })
  assert.throws(() => act(ended, guest, ended.rev, { type: 'resign' }, 400), error(409))
})

test('a two-player rematch swaps both seats, preserves settings and starts a fresh timed round', () => {
  const start = game({ color: 'b', clock: '5+0', size: 8 })
  assert.throws(() => act(start, host, start.rev, { type: 'rematch' }, 201), error(409))
  const moved = line(start, 'a1b3')
  const resigned = submit(moved, guest, { type: 'resign' }, 500)
  assert.deepEqual(resigned.result, { winner: 'b', reason: 'resign' })
  const offer = submit(resigned, host, { type: 'rematch' }, 90_000)
  assert.deepEqual(offer.remaining, resigned.remaining)
  assert.equal(offer.rematch, 'b')
  assert.throws(() => act(offer, host, offer.rev, { type: 'rematch' }, 90_001), error(409))
  const next = submit(offer, guest, { type: 'rematch' }, 100_000)
  assert.equal(next.round, 2)
  assert.equal(next.host, 'w')
  assert.equal(next.id, start.id)
  assert.equal(next.phase, 'playing')
  assert.equal(next.rematch, null)
  assert.equal(next.result, null)
  assert.equal(next.asOf, 100_000)
  assert.deepEqual(next.remaining, { w: 300_000, b: 300_000 })
  assert.deepEqual(next.players, { w: host, b: guest })
  assert.deepEqual(next.moves, [])
  assert.deepEqual(next.position, initial('once', false, 8))
  assert.equal(view(next, host, next.asOf).side, 'w')
  assert.equal(view(next, guest, next.asOf).side, 'b')
  assert.throws(() => act(next, guest, offer.rev, { type: 'resign' }, 100_001), error(409))
})

test('mate and repetition end online games automatically and prevent further moves', () => {
  const mate = line(game(), 'e2e3 d5d4 a1b3 c6f3')
  assert.deepEqual(mate.result, { winner: 'b', reason: 'mate' })
  assert.equal(mate.phase, 'finished')
  const cycle = 'g1f3 g8f6 f3g1 f6g8'
  const draw = line(game({ size: 8, variant: 'plain' }), cycle + ' ' + cycle)
  assert.deepEqual(draw.result, { winner: null, reason: 'repetition' })
  assert.equal(draw.phase, 'finished')
  assert.throws(
    () =>
      act(
        draw,
        host,
        draw.rev,
        {
          type: 'move',
          move: find(draw, 'g1f3'),
        },
        500,
      ),
    error(409),
  )
})

test('modern jumps can capture and spend the special move only once', () => {
  const played = line(game(), 'a2a3 b5b3 a1b3')
  assert.equal(played.position.board[19], 'R')
  assert.equal(played.position.rights.w, false)
  assert.deepEqual(decodeReplay(view(played, guest, 300).hash)?.moves.at(-1), {
    from: 30, to: 19, jump: true,
  })
})

test('old snapshots keep their own setup, legal moves, replay codes and empty castling rights', () => {
  const base = game({ size: 8 })
  const { setup: _oldSetup, castling: _oldRights, ...position } = initial('once', false, 8, 'old')
  const { setup: _newSetup, ...metadata } = base
  const raw = JSON.stringify({ ...metadata, position })
  const restored = restoreMatch(JSON.parse(raw))
  assert.equal(restored.setup, 'old')
  assert.deepEqual(restored.position, initial('once', false, 8, 'old'))
  assert.equal(view(restored, guest, 200).hash, '#3o8.')
  const moved = line(restored, 'h1g1 h8g8')
  assert.equal(decodeReplay(view(moved, guest, 300).hash)?.setup, 'old')
})

test('both castling forms require the correct wing and 960 rematches get a fresh setup', (t) => {
  // Scharnagl 518 has the same pieces as standard chess but uses king-to-rook notation.
  t.mock.method(crypto, 'getRandomValues', (sample: Uint16Array) => {
    sample[0] = 518
    return sample
  })
  for (const setup of ['standard', '960'] as const) {
    const start = game({ size: 8, setup })
    const expected = setup === '960' ? 518 : 'standard'
    assert.equal(start.setup, expected)
    assert.equal(view(start, visitor, 200).setup, expected)
    const ready = line(start, 'g1f3 g8f6 e2e4 e7e5 f1e2 f8e7')
    const move = find(ready, setup === '960' ? 'e1h1' : 'e1g1')
    assert.equal(move.castle, 'k')
    for (const castle of ['q', undefined] as const) {
      assert.throws(() => submit(ready, host, { type: 'move', move: { ...move, castle } }), error(400))
    }
    const done = submit(ready, host, { type: 'move', move })
    const replay = decodeReplay(view(done, guest, 400).hash)
    assert.equal(replay?.setup, expected)
    assert.deepEqual(replay?.moves.at(-1), move)
    assert.equal(done.position.board[62], 'K')
    assert.equal(done.position.board[61], 'R')
    const end = submit(done, guest, { type: 'resign' })
    const offered = submit(end, host, { type: 'rematch' })
    assert.equal(offered.setup, expected)
    const next = submit(offered, guest, { type: 'rematch' })
    assert.equal(next.setup, setup === '960' ? 519 : 'standard')
    assert.equal(next.position.setup, next.setup)
    assert.equal(decodeReplay(view(next, guest, 500).hash)?.setup, next.setup)
  }
})

test('a modern eight-file game accepts a knight promotion and verifies it on replay', () => {
  const played = line(game({ size: 8 }), 'h2h4 a7a6 h4h5 g7g5 h5g6 h7h6 g6g7 a6a5 g7h8N')
  assert.equal(played.position.board[7], 'N')
  assert.equal(decodeReplay(view(played, guest, 300).hash)?.moves.at(-1)?.promotion, 'N')
})

test('the last replay slot is a draw unless the move has already ended the game', () => {
  // Synthetic histories isolate the serialization boundary from chess legality.
  for (const [prefix, coord, reason] of [
    ['a2a3', 'a5a4', 'limit'],
    ['e2e3 d5d4 a1b3', 'c6f3', 'mate'],
  ]) {
    const p = line(game(), prefix)
    const nearLimit = { ...p, moves: Array<Move>(1023).fill(p.moves[0]!) }
    const ended = line(nearLimit, coord)
    assert.equal(ended.result?.reason, reason)
    assert.equal(ended.phase, 'finished')
    assert.equal(ended.moves.length, 1024)
    assert.doesNotThrow(() => view(ended, host, 300))
  }
})

test('storage rejects malformed seats, offers and result fields before sending a view', () => {
  const playing = game()
  const offered = submit(playing, host, { type: 'draw' })
  const draw = submit(offered, guest, { type: 'draw' })
  const rematch = submit(draw, host, { type: 'rematch' })
  const timed = game({ clock: '1+0' })
  const flagged = tick(timed, timed.asOf + 60_000)
  const mate = line(game({ size: 8, variant: 'plain' }), 'f2f3 e7e5 g2g4 d8h4')
  for (const match of [playing, offered, draw, rematch, timed, flagged, mate]) {
    assert.deepEqual(restoreMatch(JSON.parse(JSON.stringify(match))), match)
  }
  for (const broken of [
    { ...playing, players: { ...playing.players, admin: true } },
    { ...playing, drawOffer: { side: 'w' } },
    { ...playing, rematch: 'b' },
    { ...playing, result: { winner: 'w', reason: 'resign' } },
    { ...draw, result: null },
    { ...draw, drawOffer: 'w' },
    { ...draw, result: { winner: 'w', reason: 'agreement' } },
    { ...draw, result: { winner: null, reason: 'unexpected' } },
    { ...draw, result: { ...draw.result, extra: true } },
    { ...flagged, remaining: timed.remaining },
    { ...mate, result: { winner: 'w', reason: 'mate' } },
  ]) assert.throws(() => restoreMatch(broken as Match), /Inconsistent stored game/)
})
