import assert from 'node:assert/strict'
import { lab } from './qa-runtime.mjs'

// Exercise both sides of the desktop navigation breakpoint and a phone rotation.
const screens = [
  [1440, 900],
  [1100, 640],
  [1099, 768],
  [1100, 639],
  [390, 844],
  [844, 390],
]

// Normalize browser color serialization and allow the exact palette to evolve.
function grove() {
  const ctx = document.createElement('canvas').getContext('2d')
  function rgb(selector) {
    ctx.clearRect(0, 0, 1, 1)
    ctx.fillStyle = getComputedStyle(document.querySelector(selector)).backgroundColor
    ctx.fillRect(0, 0, 1, 1)
    return ctx.getImageData(0, 0, 1, 1).data
  }
  const [r, g, b] = rgb('#board .sq.dark')
  const [red, green, blue] = rgb('#board .sq.light')
  return document.body.dataset.theme === 'grove' &&
    g > Math.max(r, b) && Math.min(red, green) > 200 && blue > 145 &&
    blue < red && red + green + blue > r + g + b + 120
}

// Work in CSS pixels. Leave room for fractional grid tracks, borders and rounding.
async function layout(size) {
  await document.fonts.ready
  window.scrollTo(0, 0)
  const issues = []
  const check = (ok, message) => {
    if (!ok) issues.push(message)
  }
  const box = (selector) => document.querySelector(selector).getBoundingClientRect()
  const fits = (r) =>
    r.width > 0 && r.height > 0 && r.left >= -1 && r.top >= -1 &&
    r.right <= innerWidth + 1 && r.bottom <= innerHeight + 1
  const hit = (el, r) => el.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2))
  const board = box('#board')
  const bar = box('header .bar')
  const side = box('aside')
  const top = box('#opponent')
  const bottom = box('#player')
  const rail = innerWidth >= 1100 && innerHeight >= 640
  for (const selector of ['header .bar', 'header nav', 'header .links', '#board', '#opponent', '#player', '#actions'])
    check(fits(box(selector)), selector + ' outside the viewport')
  for (const button of document.querySelectorAll('header button, #actions button')) {
    const r = button.getBoundingClientRect()
    if (r.width && r.height)
      check(fits(r) && (button.disabled || hit(button, r)), button.dataset.act + ' clipped or covered')
  }
  check(
    rail ? bar.right <= board.left : bar.bottom <= Math.min(board.top, top.top),
    rail ? 'expected left rail' : 'expected top bar',
  )
  check(top.bottom <= bottom.top, 'player bars overlap')
  check(
    (top.bottom <= board.top && board.bottom <= bottom.top) ||
      (board.right <= top.left && board.right <= bottom.left),
    'player bars overlap board',
  )
  check(side.left >= board.right || (!rail && side.top >= board.bottom), 'side panel overlaps board')
  check(side.left >= bottom.right || side.top >= bottom.bottom, 'side panel overlaps players')
  if (rail) check(fits(side), 'desktop side panel outside viewport')
  for (const el of document.querySelectorAll('html, #actions, #history, #history .scrollbar, .player'))
    check(el.scrollWidth <= el.clientWidth + 1, (el.id || el.className || el.tagName) + ' overflows horizontally')

  const cells = [...document.querySelectorAll('#board .sq')]
  const unit = board.width / size
  check(Math.abs(board.width - board.height) <= 1, 'board is not square')
  check(board.width >= Math.min(520, 0.6 * innerHeight, 0.8 * innerWidth), 'board too small')
  check(cells.length === size * size, 'wrong number of squares')
  for (const cell of cells) {
    const r = cell.getBoundingClientRect()
    check(
      Math.abs(r.width - unit) <= 1 && Math.abs(r.height - unit) <= 1 && fits(r) && hit(cell, r),
      'misshapen or obstructed square ' + cell.ariaLabel,
    )
  }
  return issues
}

const { browser, origin, close } = await lab(process.argv[2])
const problems = []
try {
  const page = await browser.newPage({ serviceWorkers: 'block', reducedMotion: 'reduce' })
  page.setDefaultTimeout(10000)
  await page.goto(origin)
  const square = (name) => page.locator(`#board .sq[aria-label^="${name} "]`)
  await square('a1').waitFor()
  if (!(await page.evaluate(grove))) problems.push('Expected Grove with green and ivory squares')
  async function inspect(size, state) {
    const { width, height } = page.viewportSize()
    for (const issue of await page.evaluate(layout, size))
      problems.push(`${width}×${height} ${state} — ${issue}`)
  }
  for (const [width, height] of screens) {
    await page.setViewportSize({ width, height })
    await inspect(6, 'start')
  }

  // Fill enough rows to scroll the move list. Both players have captures.
  await page.locator('[data-act=new]:visible').first().click()
  await page.locator('dialog [data-val="8"]').click()
  await page.selectOption('#variant', 'plain')
  await page.locator('dialog [data-val=local]').click()
  await page.locator('dialog [data-act=start]').click()
  const line = [
    'e2e4 e7e5 g1f3 b8c6 f1b5 a7a6 b5c6 d7c6 e1g1 f8d6',
    'd2d4 e5d4 d1d4 f7f6 b1c3 g8e7 c1e3 e8g8 a1d1 d8e8',
    'd4c4 g8h8 f3d4 b7b5 c4d3 c8b7 d4e6 f8f7 e6c5 d6c5 e3c5',
  ].join(' ').split(' ')
  // Use the board's own click handler to prepare the fixture in one browser task.
  await page.evaluate((moves) => {
    for (const move of moves)
      for (const name of [move.slice(0, 2), move.slice(2)])
        document.querySelector(`#board .sq[aria-label^="${name} "]`).click()
  }, line)
  const moves = page.locator('#history .move')
  assert.equal(await moves.count(), line.length)
  for (const [width, height] of screens) {
    await page.setViewportSize({ width, height })
    // The selected move must stay visible on rotation without clicking or
    // scrolling first. Wait for layout and the browser's resize callbacks.
    await page.waitForFunction(() => {
      const current = document.querySelector('.move[aria-current=step]')
      const list = current.closest('.scrollbar').getBoundingClientRect()
      const r = current.getBoundingClientRect()
      return r.top >= list.top - 1 && r.bottom <= list.bottom + 1
    })
    await moves.nth(6).click()
    for (const [key, ply, piece] of [
      [null, 7, 'White bishop'],
      ['ArrowLeft', 6, 'Black knight'],
      ['ArrowRight', 7, 'White bishop'],
      ['Home', 0, 'empty'],
      ['End', line.length, 'Black pawn'],
    ]) {
      if (key) await page.keyboard.press(key)
      const state = key || 'click'
      const label = `${width}×${height} ${state}`
      assert.ok((await square('c6').getAttribute('aria-label')).includes(piece), label + ' wrong position')
      const current = page.locator('#history .move[aria-current=step]')
      assert.equal(await current.count(), ply ? 1 : 0, label)
      if (ply) {
        assert.equal(await moves.nth(ply - 1).getAttribute('aria-current'), 'step', label)
        const visible = await current.evaluate((el) => {
          const list = el.closest('.scrollbar').getBoundingClientRect()
          const r = el.getBoundingClientRect()
          return r.top >= list.top - 1 && r.bottom <= list.bottom + 1
        })
        if (!visible) problems.push(label + ' current move clipped in history')
      }
      await inspect(8, state)
    }
    assert.equal(await moves.count(), line.length, 'Review changed the game')
  }
} finally {
  await close()
}
assert.equal(problems.length, 0, problems.slice(0, 12).join('\n'))
console.log('Verified board fit and move review at', screens.length, 'viewport sizes.')
