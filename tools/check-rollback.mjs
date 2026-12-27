// Restore a synthetic mid-game snapshot and replay subsequent committed turns.
// Only the current local Worker and a private temporary SQLite file are used.
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync, backup } from 'node:sqlite'
import { localDatabase } from '../server/local.ts'
import { decodeReplay } from '../src/replay.ts'
import worker from '../worker-dist/server/index.js'

const origin = 'https://isolated.example'
const player = () => randomBytes(16).toString('hex')
const white = player()
const black = player()
async function request(db, token, command, status = 200) {
  const input = new Request(origin + '/api/room', {
    method: 'POST',
    headers: { origin, 'content-type': 'application/json' },
    body: JSON.stringify({ ...command, token }),
  })
  const response = await worker.fetch(input, { DB: db })
  assert.equal(response.status, status, 'Unexpected status for ' + command.type)
  return response.json()
}

function move(game, from, to, jump = false) {
  return { type: 'act', id: game.id, rev: game.rev, action: { type: 'move', move: { from, to, jump } } }
}

async function create(db, setup, clock = 'none') {
  const options = { size: 8, variant: 'once', clock, color: 'w', setup }
  const { id } = await request(db, white, { type: 'create', options })
  return request(db, black, { type: 'join', id })
}

const directory = mkdtempSync(join(tmpdir(), 'rankshift-recovery-'))
const source = new DatabaseSync(':memory:')
let restored
try {
  for (const name of ['0000_matches.sql', '0001_room_limits.sql']) {
    const schema = readFileSync(new URL('../worker-dist/drizzle/' + name, import.meta.url), 'utf8')
    assert.equal(schema, readFileSync(new URL('../drizzle/' + name, import.meta.url), 'utf8'))
    source.exec(schema)
  }
  const live = localDatabase(source)
  const game = await create(live, 'standard')
  const first = await request(live, white, move(game, 56, 41, true)) // Jump Ra1 to b3
  const checkpoint = await request(live, black, move(first, 12, 28)) // e7 to e5
  assert.match(checkpoint.hash, /^#4o8s\./)
  assert.equal(decodeReplay(checkpoint.hash)?.moves.length, 2)
  const random = await create(live, '960', '7+4')
  assert.match(random.hash, /^#4o8r[0-9]{3}\./)
  const file = join(directory, 'checkpoint.sqlite')
  await backup(source, file)
  const whiteAction = move(checkpoint, 41, 40)
  const third = await request(live, white, whiteAction)
  const blackAction = move(third, 8, 24)
  const fourth = await request(live, black, blackAction)
  assert.equal(decodeReplay(fourth.hash)?.moves.length, 4)

  restored = new DatabaseSync(file)
  assert.equal(restored.prepare('PRAGMA integrity_check').get().integrity_check, 'ok')
  assert.equal(restored.prepare('SELECT count(*) AS rows FROM matches').get().rows, 2)
  assert.ok(restored.prepare('SELECT count(*) AS rows FROM room_limits').get().rows > 0)
  const recovered = localDatabase(restored)
  const read = { type: 'read', id: game.id }
  for (const [token, side] of [
    [white, 'w'],
    [black, 'b'],
  ]) {
    const view = await request(recovered, token, read)
    assert.equal(view.side, side)
    assert.equal(view.rev, checkpoint.rev)
    assert.equal(view.hash, checkpoint.hash)
    assert.equal(view.turn, 'w')
  }
  const other = await request(recovered, black, { type: 'read', id: random.id })
  assert.equal(other.hash, random.hash)
  assert.equal(other.setup, random.setup)
  assert.equal(other.clock, '7+4')
  assert.equal(other.remaining.b, 420_000)
  assert.ok(other.remaining.w > 0 && other.remaining.w <= random.remaining.w)
  assert.equal((await request(recovered, player(), read)).hash, '')
  // Actions from a newer revision cannot be applied out of sequence.
  await request(recovered, black, blackAction, 409)
  const replayed = await request(recovered, white, whiteAction)
  assert.equal(replayed.hash, third.hash)
  const final = await request(recovered, black, blackAction)
  assert.equal(final.hash, fourth.hash)
  assert.equal(final.rev, fourth.rev)
  assert.equal((await request(live, white, read)).hash, fourth.hash)
  console.log(
    'SQLite restore preserved both seats, standard and Chess960 starts, and replayed committed turns.',
  )
} finally {
  restored?.close()
  source.close()
  rmSync(directory, { recursive: true, force: true })
}
