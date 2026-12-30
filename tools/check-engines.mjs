// Optional cross-engine smoke. Install Playwright's Firefox and WebKit into
// an isolated browser cache, then run after the production multiplayer build.
import assert from 'node:assert/strict'
import { firefox, webkit } from 'playwright-core'
import { lab } from './qa-runtime.mjs'
const { origin, close } = await lab()
try {
  for (const engine of [firefox, webkit]) {
    if (process.argv[2] && engine.name() !== process.argv[2]) continue
    let browser,
      phase = 'launch'
    try {
      browser = await engine.launch({ headless: true, executablePath: engine.executablePath() })
      const problems = []
      const create = async (width) => {
        const p = await browser.newPage({ viewport: { width, height: 850 }, serviceWorkers: 'block' })
        p.setDefaultTimeout(12000)
        p.on('pageerror', () => problems.push('page exception'))
        p.on('response', (res) => {
          if (res.status() >= 400) problems.push('unexpected HTTP ' + res.status())
        })
        p.on('request', (req) => {
          if (req.url().startsWith('http') && new URL(req.url()).origin !== origin)
            problems.push('off-origin request')
        })
        await p.goto(origin)
        await p.locator('.sq').first().waitFor()
        return p
      }
      const act = (p, name) =>
        p
          .locator('[data-act="' + name + '"]:visible')
          .first()
          .click()
      const cell = (p, s) => p.locator('.sq[aria-label^="' + s + ' "]').click()
      phase = 'bot'
      const p = await create(1366)
      await cell(p, 'a2')
      await cell(p, 'a3')
      await p.locator('.move').nth(1).waitFor()
      phase = 'quick inputs and local game'
      await act(p, 'undo')
      await act(p, 'new')
      for (const val of ['8', '960', 'local']) await p.locator('[data-val="' + val + '"]').click()
      await act(p, 'start')
      await p.evaluate(() => {
        for (let i = 0; i < 10; i++) document.querySelector('[data-act=flip]').click()
        for (let i = 0; i < 6; i++) document.querySelector('[data-act=audio]').click()
      })
      assert.equal(await p.locator('.sq').first().getAttribute('data-sq'), '0')
      assert.equal(await p.locator('.sound').getAttribute('aria-pressed'), 'true')
      await cell(p, 'e2')
      await cell(p, 'e4')
      await p.reload()
      assert.equal(await p.locator('.move').count(), 1)
      assert.match(await p.locator('#hero').innerText(), /Chess960/)
      phase = 'replay and navigation'
      await act(p, 'share')
      const link = await p.locator('#link').inputValue()
      await act(p, 'close')
      await act(p, 'puzzle')
      await act(p, 'hint')
      assert.equal(await p.locator('.hint').count(), 1)
      await p.goto(link)
      await p.locator('[data-act=continue]').waitFor()
      await act(p, 'watch')
      await p.locator('[data-act=watch][aria-label=Pause]').waitFor()
      await p.locator('.move.current[data-index="1"]').waitFor()
      assert.equal(await p.locator('[data-act=watch]').getAttribute('aria-label'), 'Watch')
      assert.equal(await p.locator('#board [tabindex="0"]').count(), 1)
      await act(p, 'play')
      phase = 'online invitation'
      const guest = await create(390)
      await act(p, 'online')
      await p.locator('[data-option=clock][data-val=custom]').click()
      await p.selectOption('#clock-minutes', '12')
      await p.selectOption('#clock-increment', '6')
      await p.locator('[data-option=color][data-val=w]').click()
      await p.locator('[data-act=createInvite]').evaluate((b) => {
        b.click()
        b.click()
      })
      const invite = await p.locator('#link').inputValue()
      await guest.goto(invite)
      assert.match(await guest.innerText('.room-details'), /12 \+ 6/)
      await guest.locator('[data-act=join]').evaluate((b) => {
        b.click()
        b.click()
      })
      for (const t of [p, guest]) await t.locator('[data-act=roomInfo]').waitFor()
      phase = 'move and seat restoration'
      await cell(p, 'e2')
      await cell(p, 'e4')
      await guest.locator('.move').first().waitFor()
      await guest.reload()
      await guest.locator('[data-act=roomInfo]').waitFor()
      assert.equal(await guest.locator('.move').count(), 1)
      assert.match(await guest.innerText('.room-summary'), /12 \+ 6/)
      await guest.locator('[data-clock=b].ticking').waitFor()
      assert.equal(await guest.locator('.sq').first().getAttribute('data-sq'), '63')
      assert.ok(await guest.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
      assert.deepEqual(problems, [])
      console.log(
        engine.name(),
        browser.version(),
        'passed bot, undo, rapid inputs, Chess960, replay, puzzles, custom clock, two seats, move sync and reload',
      )
    } catch (error) {
      console.error(
        engine.name(),
        'failed in',
        phase,
        error.name,
        error.stack?.split('\n').find((s) => s.includes('check-engines.mjs:')),
      )
      if (phase === 'launch')
        console.error(
          error.message
            .split('\n')
            .filter((s) => s.includes('.so') || s.includes('dependencies'))
            .join(' ')
            .slice(0, 280),
        )
      process.exitCode = 1
    } finally {
      await browser?.close()
    }
  }
} finally {
  await close()
}
