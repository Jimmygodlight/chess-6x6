import { legalMoves, square as coord } from '../src/engine.ts'
import { puzzleSession } from '../src/session.ts'
import { puzzles } from '../src/puzzles.ts'

/** Drive the rendered controls in a fresh browser context against the loopback QA build. */
export async function game({ page, origin, step, click, act, expect, square }) {
  expect.ok(['127.0.0.1', 'localhost'].includes(new URL(origin).hostname))
  expect.equal(new URL(page.url()).origin, origin)
  const cell = (name) => page.locator(`#board .sq[aria-label^="${name} "]`)
  const label = (name) => cell(name).getAttribute('aria-label')
  const saved = () => page.evaluate(() => JSON.parse(localStorage.getItem('knight-v1-game') || '{}'))
  const count = () => page.locator('#history .move').count()
  const press = (key) => page.keyboard.press(key)
  const move = async (code) => {
    await square(code.slice(0, 2))
    await square(code.slice(2))
  }
  const line = async (moves) => {
    for (const code of moves.split(' ')) await move(code)
  }
  const option = async (key, value) => {
    const selector = `dialog[open] [data-option="${key}"][data-val="${value}"]`
    await click(selector)
    if (key !== 'liveLevel')
      expect.equal(await page.locator(selector).getAttribute('aria-pressed'), 'true')
  }
  const rules = async (variant) => {
    await page.locator('#variant').selectOption(variant)
    expect.equal(await page.locator('#variant').inputValue(), variant)
  }
  const local = async (size, variant, layout = 'standard') => {
    await act('new')
    await option('size', size)
    if (size === 8) await option('layout', layout)
    await rules(variant)
    await option('opponent', 'local')
    await act('start')
    expect.equal(await page.locator('.sq').count(), size * size)
    const record = await saved()
    expect.equal(record.opponent, 'local')
    const prefix = '#4' + { once: 'o', plain: 'n', pawn: 'p' }[variant] + size
    expect.ok(record.hash.startsWith(prefix + (layout === '960' ? 'r' : 's.')))
    expect.equal(await count(), 0)
  }

  await step(
    'New game',
    'New game|Computer|Easy|Medium|Hard|Random color|Start game',
    'Selections update immediately and the resolved seat is saved.',
    async () => {
      // Use the real Web Audio context, recording whether initialization
      // blocked the first setup gesture on browsers that can defer it.
      await page.evaluate(() => {
        if (!window.requestIdleCallback || !window.AudioContext) return
        const original = window.AudioContext
        window.AudioContext = new Proxy(original, {
          construct(target, args) {
            window.audioBeforeSetup = !document.querySelector('dialog[open]')
            window.AudioContext = original
            return Reflect.construct(target, args)
          },
        })
      })
      await act('new')
      expect.notEqual(await page.evaluate(() => window.audioBeforeSetup), true)
      await option('opponent', 'bot')
      for (const level of ['hard', 'medium', 'easy']) await option('difficulty', level)
      await option('color', 'random')
      await act('start')
      const first = await saved()
      expect.ok(['w', 'b'].includes(first.human))
      expect.equal(first.level, 'easy')
      expect.equal(first.opponent, 'bot')
      if (first.human === 'b') await page.locator('#history .move').first().waitFor()
      await page.reload()
      await page.locator('.sq').first().waitFor()
      expect.equal((await saved()).human, first.human)
      expect.equal(
        await page.locator('.sq').first().getAttribute('data-sq'),
        first.human === 'w' ? '0' : '35',
      )
      return 'Random resolved to a stored player color and the board reopened facing that player.'
    },
  )

  await step(
    'Computer',
    'Play as Black|Play as White|Change difficulty|Live Easy|Live Medium|Live Hard',
    'The computer starts as White. Changing search level preserves the position.',
    async () => {
      await act('new')
      await option('color', 'b')
      await act('start')
      await page.locator('#history .move').first().waitFor()
      expect.equal((await saved()).human, 'b')
      const before = (await saved()).hash
      for (const level of ['medium', 'easy', 'hard']) {
        await act('level')
        await option('liveLevel', level)
        const { hash, level: selected } = await saved()
        expect.equal(hash, before)
        expect.equal(selected, level)
      }
      await page.reload()
      await page.locator('[data-act=level]').waitFor()
      expect.match(await page.locator('[data-act=level]').innerText(), /Hard/)
      await act('new')
      await option('color', 'w')
      await act('start')
      expect.equal((await saved()).human, 'w')
      expect.equal(await count(), 0)
      return 'The bot played White, all three live levels saved the same game and White started with an empty history.'
    },
  )

  await step(
    'Local play',
    '6×6|Knight Shift|Local player|Flip|F shortcut|Board arrow keys|Board Home and End|Space|Enter|Undo',
    'Flip the board both ways, move by keyboard and restore the initial board.',
    async () => {
      await local(6, 'once')
      const first = page.locator('#board .sq').first()
      expect.equal(await first.getAttribute('data-sq'), '0')
      const flip = await page.locator('#actions [data-act=flip]').elementHandle()
      const hero = await page.locator('#hero article').elementHandle()
      const history = await page.locator('#history .empty').elementHandle()
      await act('flip')
      expect.equal(await first.getAttribute('data-sq'), '35')
      expect.equal(await page.locator('#player strong').textContent(), 'Black')
      expect.ok(await flip.evaluate((b) => b === document.activeElement))
      await cell('a2').focus()
      const focused = (sq) => cell(sq).evaluate((b) => b === document.activeElement)
      await press('Home')
      expect.ok(await focused('f2'))
      await press('End')
      expect.ok(await focused('a2'))
      await press('f')
      await press('End')
      expect.ok(await focused('f2'))
      await press('Home')
      expect.ok(await focused('a2'))
      expect.equal(await first.getAttribute('data-sq'), '0')
      expect.equal(await page.locator('#player strong').textContent(), 'White')
      expect.ok(await cell('a2').evaluate((b) => b === document.activeElement))
      expect.ok(await history.evaluate((panel) => panel.isConnected))
      await press('ArrowLeft')
      await press('ArrowRight')
      await press('ArrowDown')
      await press('ArrowUp')
      expect.equal(await cell('b2').evaluate((b) => b === document.activeElement), true)
      await press('Space')
      expect.equal(await cell('b2').getAttribute('aria-pressed'), 'true')
      expect.ok(await hero.evaluate((panel) => panel.isConnected))
      await press('ArrowUp')
      await press('Enter')
      expect.match(await label('b3'), /White pawn/)
      await act('undo')
      expect.equal(await count(), 0)
      expect.match(await label('b2'), /White pawn/)
      expect.ok(await page.locator('[data-act=undo]').isDisabled())
      return '36 squares, reversed and restored orientation, keyboard b3, then undo to zero moves.'
    },
  )

  await step(
    'Board annotations',
    'Right-click circle|Toggle circle|Right-drag arrow|Toggle arrow|Escape clear|Left-click clear',
    'Marks toggle and clear without changing the game.',
    async () => {
      const mark = page.locator('.board-annotations [data-mark]')
      await cell('a3').click({ button: 'right' })
      expect.equal(await mark.count(), 1)
      await cell('a3').click({ button: 'right' })
      expect.equal(await mark.count(), 0)
      const center = async (name) => {
        const box = await cell(name).boundingBox()
        return [box.x + box.width / 2, box.y + box.height / 2]
      }
      const draw = async () => {
        await page.mouse.move(...(await center('a2')))
        await page.mouse.down({ button: 'right' })
        await page.mouse.move(...(await center('d4')), { steps: 8 })
        await page.mouse.up({ button: 'right' })
      }
      await draw()
      expect.equal(await page.locator('.board-annotations path').count(), 1)
      await draw()
      expect.equal(await mark.count(), 0)
      await draw()
      await press('Escape')
      expect.equal(await mark.count(), 0)
      await cell('d4').click({ button: 'right' })
      await square('a2')
      expect.equal(await mark.count(), 0)
      await press('Escape')
      expect.equal(await count(), 0)
      return 'Ring and arrow appeared and cleared. The move list stayed empty.'
    },
  )

  await step(
    'Knight Shift',
    'Show jumps|Hide jumps|J shortcut|Escape selection|Jump to empty square',
    'The power filters choices, highlights landings, and is spent once.',
    async () => {
      await act('jumps')
      expect.ok(await page.locator('.sq.eligible').count())
      await act('jumps')
      expect.equal(await page.locator('.sq.eligible').count(), 0)
      await press('j')
      await square('a1')
      expect.match(await label('b3'), /jump/)
      await press('Escape')
      expect.equal(await page.locator('.sq.chosen, .sq.eligible').count(), 0)
      await move('a1b3')
      expect.match(await label('b3'), /White rook/)
      expect.match(await page.locator('#player .badge').textContent(), /Jump used/)
      await page.reload()
      await page.locator('.sq').first().waitFor()
      expect.match(await label('b3'), /White rook/)
      expect.match(await page.locator('#player .badge').textContent(), /Jump used/)
      await act('undo')
      expect.match(await page.locator('#player .badge').textContent(), /Jump ready/)
      return 'The rook landed on b3. Reload preserved the spent jump and undo restored it.'
    },
  )

  await step(
    'Pawns',
    'Drag piece|Click piece|Double pawn push|En passant',
    'A valid double push immediately exposes a diagonal capture and removes the passed pawn.',
    async () => {
      await cell('a2').dragTo(cell('a3'))
      expect.match(await label('a3'), /White pawn/)
      await move('b5b3')
      await square('a3')
      expect.match(await label('b4'), /en passant/)
      await square('b4')
      expect.match(await label('b3'), /empty/)
      expect.match(await label('b4'), /White pawn/)
      expect.equal(await count(), 3)
      return 'Drag a3, reply b3 and en passant axb4 removed the pawn from b3.'
    },
  )

  await step(
    'Take My Pawn',
    'Take My Pawn|Jump recapture',
    'A lost pawn unlocks a one-turn jump.',
    async () => {
      await local(6, 'pawn')
      await line('b2b3 c5c4 f2f3 c4b3')
      expect.match(await page.locator('#player .badge').textContent(), /Jump ready/)
      await square('a1')
      expect.match(await label('b3'), /jump capture/)
      await square('b3')
      expect.match(await label('b3'), /White rook/)
      expect.match(await page.locator('#opponent .badge').textContent(), /Jump ready/)
      return 'White reclaimed b3 with the rook. Black earned the next jump for losing its pawn.'
    },
  )

  await step(
    'Plain Six',
    'Plain Six|Black promotion',
    'A six-file pawn has three choices and promotes to the correct color.',
    async () => {
      await local(6, 'plain')
      expect.equal(await page.locator('.player .badge').count(), 0)
      await line('b2b3 a5a4 a2a3 a4b3 f2f3 b3b2 f3f4 b2a1')
      expect.equal(await page.locator('dialog[open] [data-promote]').count(), 3)
      await click('dialog[open] [data-promote="2"]')
      expect.match(await label('a1'), /Black bishop/)
      expect.match(await page.locator('.move').last().textContent(), /bxa1=B/)
      return 'Black captured the rook and promoted to a bishop. The chooser excluded knights on the six-file board.'
    },
  )

  await step(
    'Local play',
    '7×7|Plain Seven|Knight move',
    'Real knights start on the f-file and move normally.',
    async () => {
      await local(7, 'plain')
      expect.equal(await page.locator('.sq [href="#piece-N"]').count(), 2)
      await move('f1e3')
      expect.match(await label('e3'), /White knight/)
      await act('undo')
      return '49 squares, two knights and a legal Ne3.'
    },
  )

  await step(
    'Promotion',
    'Cancel promotion|Promote to queen|Promote to rook|Promote to bishop|Promote to knight',
    'Each choice replaces the pawn, captures the rook and survives reload.',
    async () => {
      await line('a2a4 b6b4 a4b5 a6a5 b5b6 g6g5')
      await move('b6a7')
      await press('Escape')
      expect.equal(await count(), 6)
      // Cancelling the dialog may keep the pawn selected for a different landing.
      if (await page.locator('.sq.chosen').count()) await press('Escape')
      for (const [index, piece] of ['queen', 'rook', 'bishop', 'knight'].entries()) {
        await move('b6a7')
        expect.equal(await page.locator('dialog[open] [data-promote]').count(), 4)
        await click(`dialog[open] [data-promote="${index}"]`)
        await page.reload()
        await cell('a7').waitFor()
        expect.ok((await label('a7')).includes('White ' + piece))
        expect.equal(await count(), 7)
        await act('undo')
        expect.match(await label('a7'), /Black rook/)
      }
      return 'Cancel left six plies. All four promoted pieces were verified after reload and undone.'
    },
  )

  await step(
    'Classic chess',
    '8×8|Standard setup|Classic chess|Castle kingside',
    'Both pieces relocate correctly in an ordinary castle.',
    async () => {
      await local(8, 'plain')
      await line('g1f3 g8f6 g2g3 g7g6 f1g2 f8g7 e1g1')
      expect.match(await label('g1'), /White king/)
      expect.match(await label('f1'), /White rook/)
      expect.match(await page.locator('.move').last().textContent(), /O-O/)
      return 'King g1, rook f1 and O-O in move history.'
    },
  )

  await step(
    'Checkmate',
    'Play Fool’s Mate|Review board|Review previous move|Undo during mate animation|Rematch from board',
    'The king falls at checkmate and stands upright on previous positions, even during rapid review.',
    async () => {
      await page.emulateMedia({ reducedMotion: 'no-preference' })
      const kingPose = () =>
        cell('e1').locator('.man').evaluate(async (king) => {
          await Promise.all(king.getAnimations().map((a) => a.finished))
          return getComputedStyle(king).transform
        })
      await local(8, 'plain')
      await line('f2f3 e7e5 g2g4 d8h4')
      await page.locator('dialog[open] .checkmate').waitFor()
      expect.match(await page.locator('#title').textContent(), /Black wins/)
      expect.match(await page.locator('.checkmate').textContent(), /Qh4#/)
      await click('dialog[open] .choice [data-act=close]')
      expect.equal(await count(), 4)
      expect.ok(await page.locator('[data-act=resign]').isDisabled())
      expect.notEqual(await kingPose(), 'none')
      await act('prev')
      expect.equal(await label('e1'), 'e1 White king')
      expect.equal(await kingPose(), 'none')
      await act('next')
      await act('undo')
      expect.equal(await count(), 3)
      expect.equal(await kingPose(), 'none')
      await move('d8h4')
      await click('dialog[open] .choice [data-act=close]')
      await act('flip')
      expect.notEqual(await kingPose(), 'none')
      await click('#hero [data-act=rematch]')
      expect.equal(await count(), 0)
      expect.equal((await saved()).human, 'b')
      return 'The king fell on Qh4#, stood upright after Previous and Undo, and stayed tilted at mate after Flip. Rematch cleared history and swapped colors.'
    },
    'Cancel the mate animation when leaving the mating position.',
  )

  await step(
    'Resignation',
    'Resign|Keep playing|Confirm resignation|Rematch from result',
    'Cancellation preserves play, confirmation records a result and rematch resets it.',
    async () => {
      await move('e2e4')
      await act('resign')
      await click('dialog[open] .choice [data-act=close]')
      expect.equal(await count(), 1)
      expect.equal((await saved()).resigned, undefined)
      await act('resign')
      await act('confirm')
      expect.match(await page.locator('#title').textContent(), /White wins/)
      expect.equal((await saved()).resigned, 'b')
      await click('dialog[open] [data-act=rematch]')
      expect.equal((await saved()).resigned, undefined)
      expect.equal(await count(), 0)
      return 'Keep playing preserved e4. Black resigned, White won, then the result cleared.'
    },
  )

  await step(
    'Chess960',
    'Chess960 setup|Reopen Chess960|Chess960 king-to-rook castle',
    'The same random seed survives reload and castling can swap adjacent pieces.',
    async () => {
      await local(8, 'plain', '960')
      const first = await saved()
      expect.match(first.hash, /^#4n8r\d{3}\.$/)
      const cells = () =>
        page.locator('.sq').evaluateAll((arr) => arr.map((b) => b.getAttribute('aria-label')))
      const lineup = await cells()
      await page.reload()
      await page.locator('.sq').first().waitFor()
      expect.deepEqual(await cells(), lineup)
      expect.equal((await saved()).hash, first.hash)
      await page.goto(origin + '/#4n8r003.')
      await click('#hero [data-act=continue]')
      await move('f1g1')
      expect.match(await label('g1'), /White king/)
      expect.match(await label('f1'), /White rook/)
      expect.match(await page.locator('.move').last().textContent(), /O-O/)
      return 'The random lineup survived reload. In layout 3 the adjacent king and rook swapped correctly.'
    },
  )

  const beforePuzzle = (await saved()).hash
  await step(
    'Puzzles',
    'Puzzles|Daily puzzle|Wrong move|Get a hint|Show answer|Try again|Reset puzzle',
    'Wrong moves leave the puzzle playable. Revealing the answer does not earn a solve.',
    async () => {
      await act('puzzle')
      expect.match(await page.locator('.puzzleGrid').textContent(), /Daily puzzle/)
      await click('[data-puzzle="0"]')
      const p = puzzleSession(puzzles[0].line).positions.at(-1)
      const wrong = legalMoves(p)
        .map((m) => coord(m.from) + coord(m.to))
        .find((c) => c !== puzzles[0].solution)
      await move(wrong)
      expect.match(await page.locator('.puzzleGrid').textContent(), /1 unsuccessful try/)
      await act('hint')
      expect.equal(await page.locator('.sq.hint').count(), 1)
      await act('hint')
      expect.match(await page.locator('#hero h2').textContent(), /Solution/)
      expect.equal(await page.evaluate(() => localStorage.getItem('knight-v1-solved-0')), null)
      await click('#hero [data-act=restartPuzzle]')
      await click('#actions [data-act=restartPuzzle]')
      expect.match(await page.locator('#hero h2').textContent(), /Mate in one/)
      return 'Wrong move counted, hint marked one source, reveal gave no credit, and both reset buttons restored the puzzle.'
    },
  )

  for (const [n, puzzle] of puzzles.entries()) {
    await step(
      'Puzzles',
      'Puzzle ' + (n + 1),
      'The published answer mates and stores a solve.',
      async () => {
        await click(`[data-puzzle="${n}"]`)
        await move(puzzle.solution)
        expect.match(await page.locator('#hero h2').textContent(), /Solved/)
        expect.match(await page.locator('.puzzleGrid').textContent(), /Checkmate with .*#/)
        expect.equal(
          await page.evaluate((i) => localStorage.getItem('knight-v1-solved-' + i), n),
          'true',
        )
        return 'Mate marker and saved completion verified for puzzle ' + (n + 1) + '.'
      },
    )
  }
  await step(
    'Puzzles',
    'Next puzzle|Next|Back to game',
    'Next wraps and all solves survive refresh without altering play.',
    async () => {
      await click('#hero [data-act=nextPuzzle]')
      expect.equal(await page.locator('[data-puzzle].current').getAttribute('data-puzzle'), '0')
      await click('#actions [data-act=nextPuzzle]')
      expect.equal(await page.locator('[data-puzzle].current').getAttribute('data-puzzle'), '1')
      await click('#actions [data-act=play]')
      expect.equal((await saved()).hash, beforePuzzle)
      await page.reload()
      await act('puzzle')
      expect.equal(await page.locator('[data-puzzle] svg').count(), puzzles.length)
      await click('#actions [data-act=play]')
      expect.equal((await saved()).hash, beforePuzzle)
      expect.equal(await count(), 1)
      return 'Next wrapped from 7 to 1. Reload showed seven completion marks and the local castle was still saved.'
    },
  )
}
