import assert from 'node:assert/strict'
import test from 'node:test'
import { capturedBy, materialLead } from '../src/material.ts'
import { append, defaults, findMove, session } from '../src/session.ts'

test('material and captured pieces follow history, including en passant and a jump recapture', () => {
  const game = session('pawn', defaults)
  for (const m of ['a2a3', 'b5b3', 'a3b4']) append(game, findMove(game.positions.at(-1)!, m))
  assert.deepEqual(capturedBy(game, 'w', 2), [])
  assert.deepEqual(capturedBy(game, 'w', 3), ['p'])
  assert.equal(materialLead(game.positions[2], 'w'), 0)
  assert.equal(materialLead(game.positions[3], 'w'), 1)
  assert.equal(materialLead(game.positions[3], 'b'), 0)

  const reply = session('pawn', defaults)
  for (const m of ['b2b3', 'c5c4', 'f2f3', 'c4b3', 'a1b3'])
    append(reply, findMove(reply.positions.at(-1)!, m))
  assert.ok(reply.moves.at(-1)?.jump)
  assert.equal(materialLead(reply.positions[4], 'b'), 1)
  assert.equal(materialLead(reply.positions[5], 'b'), 0)
  assert.deepEqual(capturedBy(reply, 'w', 5), ['p'])
  assert.deepEqual(capturedBy(reply, 'b', 5), ['P'])
})

test('promotion adds only the new material and captured icons exclude the replaced pawn', () => {
  for (const [type, expected] of [['Q', 14], ['N', 8]] as const) {
    const game = session('plain', defaults, [], false, 8)
    for (const m of 'a2a4 b7b5 a4b5 a7a6 b5b6 a6a5 b6b7 a5a4'.split(' '))
      append(game, findMove(game.positions.at(-1)!, m))
    append(game, findMove(game.positions.at(-1)!, 'b7a8' + type))
    assert.equal(materialLead(game.positions[8], 'w'), 1)
    assert.equal(materialLead(game.positions[9], 'w'), expected)
    assert.deepEqual(capturedBy(game, 'w', 9), ['p', 'r'])
    assert.deepEqual(capturedBy(game, 'b', 9), [])
  }
})

test('Chess960 castling on a friendly rook keeps material level', () => {
  const game = session('plain', defaults, [], false, 8, 3)
  const castle = findMove(game.positions[0], 'f1g1')
  assert.ok(castle.castle)
  append(game, castle)
  assert.equal(materialLead(game.positions[1], 'w'), 0)
  assert.deepEqual(capturedBy(game, 'w', 1), [])
})
