import { lab } from './qa-runtime.mjs'
import axe from 'axe-core'
import { writeFileSync } from 'node:fs'
import assert from 'node:assert/strict'
const { browser, origin, close } = await lab(process.argv[2])
const results = []
try {
  for (const [width, height] of [
    [1366, 860],
    [820, 1024],
    [375, 812],
    [320, 568],
    [812, 375],
  ]) {
    const ctx = await browser.newContext({
      viewport: { width, height },
      hasTouch: width <= 820,
      serviceWorkers: 'block',
      reducedMotion: 'reduce',
    })
    const p = await ctx.newPage()
    p.setDefaultTimeout(4500)
    await p.goto(origin)
    await p.evaluate(axe.source)
    async function check(view, scan = true) {
      const size = await p.evaluate(() => ({
        overflow: Math.max(0, document.documentElement.scrollWidth - innerWidth),
        modalOverflow: document.querySelector('dialog[open]')
          ? Math.max(
              0,
              document.querySelector('dialog').scrollWidth -
                document.querySelector('dialog').clientWidth,
            )
          : 0,
        smallTargets: [
          ...document.querySelectorAll(
            (document.querySelector('dialog[open]') ? 'dialog ' : '') + 'button',
          ),
        ]
          .filter((e) => !e.disabled && e.offsetWidth > 0 && (e.offsetWidth < 24 || e.offsetHeight < 24))
          .map((e) => e.dataset.act || e.dataset.option || e.className)
          .filter((v, i, a) => a.indexOf(v) === i),
      }))
      const violations = scan
        ? await p.evaluate(async () => {
            const r = await window.axe.run(document, {
              runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] },
            })
            return r.violations.map((v) => ({
              id: v.id,
              count: v.nodes.length,
              examples: v.nodes
                .slice(0, 2)
                .map((n) => ({ selector: n.target.join(' '), reason: n.failureSummary?.slice(0, 190) })),
            }))
          })
        : null
      results.push({ width, height, view, ...size, violations })
    }
    const full = width === 1366 || width === 375
    const click = (selector) =>
      p
        .locator(selector + ':visible')
        .first()
        .click()
    const act = (name) => click('[data-act="' + name + '"]')
    const opt = (name) => click('[data-val="' + name + '"]')
    // The board captures touch drags. A player must be able to see every
    // rank and both clocks together, including after rotating a phone.
    async function checkGameArea() {
      await p.evaluate(() => window.scrollTo(0, 0))
      for (const item of await p.locator('#board, #actions, .timer').all()) {
        const box = await item.boundingBox()
        assert.ok(
          box && box.x >= 0 && box.y >= 0 &&
            box.x + box.width <= width + 1 && box.y + box.height <= height + 1,
          `${width}×${height} game element outside viewport: ${JSON.stringify(box)}`,
        )
      }
    }
    await check('board')
    await checkGameArea()
    if (width === 1366) {
      // Native buttons can be tabbable without an explicit tabindex attribute.
      await p.locator('#board [aria-label^="a1 "]').focus()
      await p.keyboard.press('ArrowRight')
      assert.equal(await p.locator('#board [aria-label^="b1 "]:focus-visible').count(), 1)
      const stops = await p.locator('#board button').evaluateAll((squares) =>
        squares.filter((square) => square.tabIndex === 0).map((square) => square.ariaLabel),
      )
      assert.equal(stops.length, 1, 'Expected one board tab stop, found ' + stops.join(', '))
    }
    await act('new')
    await opt('8')
    await opt('960')
    await check('setup', full)
    await opt('local')
    await act('start')
    await check('8x8', full)
    await checkGameArea()
    if (width === 320 || width === 375) {
      // A random Chess960 back rank can change legal captures. Use standard chess.
      await act('new')
      await opt('standard')
      await act('start')
      for (const move of 'a2a4 b7b5 a4b5 a7a6 b5b6 a6a5 b6b7 a5a4 b7a8'.split(' ')) {
        await click('[aria-label^="' + move.slice(0, 2) + ' "]')
        await click('[aria-label^="' + move.slice(2) + ' "]')
      }
      assert.equal(await p.locator('[data-promote]').count(), 4)
      await check('promotion', full)
      await click('[data-promote="3"]')
      assert.equal(await p.locator('[aria-label^="a8 White knight"]').count(), 1)
    }
    await act('settings')
    await check('settings', full)
    await act('privacy')
    await check('privacy dialog', full)
    assert.ok(await p.locator('#privacy .policy').evaluate(el => el.scrollWidth <= el.clientWidth))
    await click('#privacy button')
    await p.locator('#privacy').waitFor({ state: 'detached' })
    if (full)
      for (const theme of ['sage', 'clay']) {
        await opt(theme)
        await act('close')
        await check(theme)
        await act('settings')
      }
    await act('import')
    await check('import', full)
    await p.locator('#openReplay').fill('#4o8s.0kMc') // 1. e4 e5
    await act('loadReplay')
    await p.locator('#actions [data-act=watch]').waitFor()
    await check('replay', full)
    await checkGameArea()
    await act('help')
    await check('help', full)
    await act('close')
    await act('puzzle')
    await check('puzzles', full)
    await act('online')
    await check('invite setup', full)
    await opt('8')
    await opt('960')
    await opt('custom')
    assert.ok(await p.locator('.time-custom').evaluate((el) => {
      const panel = el.closest('.invite-options').getBoundingClientRect()
      const rect = el.getBoundingClientRect()
      return rect.top >= panel.top && rect.bottom <= panel.bottom
    }))
    await p.selectOption('#clock-minutes', '60')
    await p.selectOption('#clock-increment', '30')
    await check('custom time control', full)
    const create = p.locator('[data-act=createInvite]')
    const bounds = await create.boundingBox()
    assert.ok(bounds && bounds.y >= 0 && bounds.y + bounds.height <= height)
    assert.ok(await p.locator('.invite-options').evaluate((el) => el.scrollWidth <= el.clientWidth))
    await opt('3+2')
    await act('createInvite')
    await p.locator('[data-invite]').waitFor()
    await check('waiting', full)
    await act('close')
    await check('timed board', full)
    assert.equal(await p.locator('.timer').count(), 2)
    await checkGameArea()
    await p.goto(origin + '/privacy.html')
    await p.evaluate(axe.source)
    await check('privacy page', full)
    await ctx.close()
  }
} finally {
  if (process.argv[3]) writeFileSync(process.argv[3], JSON.stringify(results, null, 2) + '\n')
  await close()
}
const failures = results.filter(
  (r) => r.overflow || r.modalOverflow || r.violations?.length || r.smallTargets.length,
)
console.log(
  JSON.stringify({
    screens: results.length,
    axeScans: results.filter((r) => r.violations).length,
    failed: failures.length,
  }),
)
for (const r of failures.slice(0, 12))
  console.log(
    r.width,
    r.view,
    r.overflow,
    r.modalOverflow,
    r.smallTargets,
    r.violations?.map((v) => [v.id, v.count, v.examples[0].selector]),
  )
if (!process.argv.includes('--baseline')) assert.equal(failures.length, 0)
