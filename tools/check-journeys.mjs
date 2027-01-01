// Exercise the shipped UI against a fresh loopback database. Never log URLs,
// request bodies, storage contents, raw service errors or actual clipboard data.
import { lab } from './qa-runtime.mjs'
import expect from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
const { browser, origin, close } = await lab()
const records = [],
  problems = [],
  observed = new Set()
let current = 'begin'
const statusCounts = {}
async function newPage(options = {}) {
  const ctx = await browser.newContext({
    viewport: { width: 1366, height: 860 },
    serviceWorkers: 'block',
    permissions: ['clipboard-read', 'clipboard-write'],
    ...options,
  })
  const page = await ctx.newPage()
  page.setDefaultTimeout(5500)
  page.on('pageerror', () => problems.push('runtime exception at ' + current))
  page.on('console', (msg) => {
    if (msg.type() === 'error' && !msg.text().startsWith('Failed to load resource:'))
      problems.push('console error at ' + current)
    if (msg.type() === 'debug' && /^QA [\w+:-]+$/.test(msg.text())) observed.add(msg.text().slice(3))
  })
  page.on('response', (r) => {
    if (r.status() < 400) return
    const api = new URL(r.url()).pathname === '/api/room'
    if (!api || ![404, 409, 410, 429, 503].includes(r.status()))
      problems.push('unexpected HTTP ' + r.status() + ' at ' + current)
    statusCounts[r.status()] = (statusCounts[r.status()] || 0) + 1
  })
  page.on('requestfailed', (r) => {
    if (r.failure()?.errorText === 'net::ERR_ABORTED') return
    problems.push('request failed at ' + current)
  })
  await page.addInitScript(() => {
    addEventListener(
      'click',
      (e) => {
        const d = e.target.closest?.('button')?.dataset
        if (d)
          console.debug(
            'QA ' +
              (d.act ||
                d.pref ||
                (d.option && d.option + ':' + d.val) ||
                (d.promote !== undefined
                  ? 'promotion:' + d.promote
                  : d.puzzle !== undefined
                    ? 'puzzle:' + d.puzzle
                    : d.index
                      ? 'history'
                      : 'board')),
          )
      },
      true,
    )
    if (typeof AudioBufferSourceNode !== 'undefined') {
      window.cueCount = 0
      const start = AudioBufferSourceNode.prototype.start
      AudioBufferSourceNode.prototype.start = function (...args) {
        window.cueCount++
        return start.apply(this, args)
      }
    }
  })
  await page.goto(origin)
  await page.locator('#board button').first().waitFor()
  return page
}
async function step(area, controls, expected, run, fix = '') {
  if (process.env.QA_PROGRESS) console.log(area)
  current = area + ' / ' + controls
  const actual = await run()
  expect.ok(typeof actual === 'string' && actual.length > 0, 'Expected an observed outcome')
  for (const control of controls.split('|'))
    records.push({
      area,
      control: control.trim(),
      expected,
      actual,
      fix: fix || 'Existing behavior retained',
      status: 'Pass',
    })
}
function harness(page) {
  const click = (sel) => page.locator(sel).first().click()
  const act = (a) => click('[data-act="' + a + '"]:visible')
  const square = (s) => click('.sq[aria-label^="' + s + ' "]')
  return { page, origin, newPage, step, click, act, square, expect }
}
async function common({ page: p, click, act, square }) {
  const q = (sel) => p.locator(sel).first()
  const saved = (key) => p.evaluate((key) => JSON.parse(localStorage.getItem('knight-v1-' + key)), key)
  const pref = (key) => click('[data-pref=' + key + ']')
  await step(
    'Navigation',
    'How to play|Got it|Dialog close icon|Escape dismissal|Backdrop dismissal',
    'Read rules, return to the same position and restore focus.',
    async () => {
      await act('help')
      expect.match(await q('.modal').innerText(), /en passant/i)
      await click('.modal .primary')
      expect.ok(await q('[data-act=help]:focus').count())
      await act('help')
      await click('.titleline button')
      await act('settings')
      await p.keyboard.press('Escape')
      await act('settings')
      await p.mouse.click(4, 4)
      expect.equal(await q('dialog[open]').count(), 0)
      expect.equal(await q('.move').count(), 0)
      return 'Rules included en passant. Four dismissals returned to the intact board. Help focus restored.'
    },
    'Restore focus across modal transitions',
  )
  await step(
    'Privacy',
    'Privacy policy|Close policy|Return to settings',
    'Reading the policy leaves the board and preferences untouched.',
    async () => {
      const before = await saved('view')
      await act('settings')
      await act('privacy')
      const text = await q('#privacy .policy').innerText()
      expect.match(text, /Room access expires seven days/)
      expect.match(text, /Privacy questions and requests/)
      await p.keyboard.press('Escape')
      await q('#privacy').waitFor({ state: 'detached' })
      expect.equal(await q('[data-act=privacy]:focus').count(), 1)
      await act('close')
      expect.deepEqual(await saved('view'), before)
      expect.equal(await q('.move').count(), 0)
      return 'Escape closed the policy, restored focus in Settings and kept the current board.'
    },
  )
  await step(
    'Audio',
    'Header sound button',
    'Toggle real sound playback, reflect pressed state and remember mute.',
    async () => {
      await act('audio')
      await p.reload()
      expect.equal(await q('.sound').getAttribute('aria-pressed'), 'false')
      await act('audio')
      await p.waitForFunction(() => window.cueCount > 0)
      expect.equal((await saved('view')).sound, true)
      return 'Mute survived reload. Enabling sound decoded an asset and started a Web Audio source.'
    },
    'Load and decode only requested samples with bounded network wait',
  )
  await step(
    'Navigation',
    'Compact sidebar|Restore sidebar after reload|Expand sidebar|Open replay from sidebar',
    'A narrower menu leaves the board accessible and accepts keyboard activation.',
    async () => {
      const rail = q('[data-act=rail]')
      const fullWidth = (await q('header').boundingBox()).width
      await act('rail')
      expect.equal(await rail.getAttribute('aria-expanded'), 'false')
      expect.ok((await q('header').boundingBox()).width < fullWidth)
      await p.reload()
      expect.equal(await rail.getAttribute('aria-expanded'), 'false')
      expect.ok(await q('nav [data-act=play]').isVisible())
      expect.ok(await q('.bar').evaluate((bar) =>
        bar.scrollWidth <= bar.clientWidth + 1 &&
        [...bar.querySelectorAll('button')].every(b => b.scrollWidth <= b.clientWidth + 1)))
      expect.equal(await p.locator('.bar button span:visible').count(), 0)
      await act('replayMenu')
      expect.equal(await q('#openReplay:focus').count(), 1)
      await p.keyboard.press('Escape')
      await rail.press('Enter')
      expect.equal(await rail.getAttribute('aria-expanded'), 'true')
      expect.equal((await q('header').boundingBox()).width, fullWidth)
      return 'Menu size survived reload, Open replay focused its input and Enter restored full navigation.'
    },
  )
  for (const name of ['clay', 'sage', 'violet', 'grove'])
    await step(
      'Settings',
      'Theme ' + name,
      'Change board palette and retain it after reopening.',
      async () => {
        await act('settings')
        const sel = '[data-option=theme][data-val=' + name + ']'
        await click(sel)
        expect.ok(await q(sel + ':focus').count())
        await q('.sq.light').evaluate((e) => Promise.all(e.getAnimations().map((a) => a.finished)))
        const bg = await q('.sq.light').evaluate((e) => getComputedStyle(e).backgroundColor)
        await act('close')
        await p.reload()
        expect.equal(await q('body').getAttribute('data-theme'), name)
        expect.equal(await q('.sq.light').evaluate((e) => getComputedStyle(e).backgroundColor), bg)
        expect.equal((await saved('view')).theme, name)
        return 'Focus retained. ' + name + ' restored at ' + bg + '.'
      },
      'Maintain focus after replacing settings',
    )
  await step(
    'Settings',
    'Board coordinates|Move markers|Move animation|Game sounds switch',
    'Disable assistance, motion and audio, verify effect on play, then re-enable.',
    async () => {
      const keys = ['coords', 'hints', 'motion', 'sound']
      await act('settings')
      for (const k of keys) await pref(k)
      await act('close')
      await p.reload()
      expect.equal(await p.locator('#board small').count(), 0)
      for (const k of keys) expect.equal((await saved('view'))[k], false)
      await square('a2')
      expect.equal(await q('.sq .dot').count(), 0)
      await square('a3')
      expect.equal(await q('.sq.flying').count(), 0)
      expect.equal(await p.evaluate(() => window.cueCount), 0)
      await act('undo')
      await act('settings')
      for (const k of keys) await pref(k)
      await act('close')
      await square('a2')
      expect.ok(await q('.sq small').count())
      expect.ok(await q('.sq .dot').count())
      await p.keyboard.press('Escape')
      for (const k of keys) expect.equal((await saved('view'))[k], true)
      return 'Switches persisted off. Move completed with no dots, coordinates, flying piece or audio start. Re-enabled all four.'
    },
  )
  await step(
    'Navigation',
    'Brand home|Play tab',
    'Return from practice to the saved game without altering it.',
    async () => {
      await act('puzzle')
      await click('.brand')
      expect.ok(await q('nav [data-act=play][aria-current]').count())
      await act('puzzle')
      await click('nav [data-act=play]')
      expect.equal(await q('.puzzleGrid').count(), 0)
      return 'Both paths returned to Play with the practice grid removed.'
    },
    'Expose the active mode to assistive technology',
  )
  await step(
    'History',
    'First position|Previous move|Next move|Latest position|Move cell|Left and right history keys|History Home and End',
    'Navigate without altering the saved position or adding moves.',
    async () => {
      await act('new')
      await click('[data-val=local]')
      await act('start')
      for (const s of ['a2', 'a3', 'b5', 'b3', 'a3', 'b4']) await square(s)
      const hash = (await saved('game')).hash
      const at = async (i) =>
        expect.equal(await p.locator('.move.current[data-index="' + i + '"][aria-current]').count(), 1)
      await at(3)
      expect.equal(await q('#player .advantage').textContent(), '+1')
      expect.equal(await p.locator('#opponent .advantage').count(), 0)
      await act('prev')
      await at(2)
      expect.equal(await p.locator('.advantage').count(), 0)
      await act('next')
      await at(3)
      await act('flip')
      expect.equal(await q('#opponent .advantage').textContent(), '+1')
      await act('flip')
      await act('first')
      expect.equal(await q('.move.current').count(), 0)
      await act('last')
      await at(3)
      await click('[data-index="1"]')
      await at(1)
      await p.keyboard.press('ArrowRight')
      await at(2)
      await p.keyboard.press('ArrowLeft')
      await at(1)
      await p.keyboard.press('Home')
      expect.equal(await q('.move.current').count(), 0)
      await p.keyboard.press('End')
      await at(3)
      await p.reload()
      await at(3)
      expect.equal((await saved('game')).hash, hash)
      expect.match(await q('[aria-label^="b4 "]').getAttribute('aria-label'), /White pawn/i)
      return 'Buttons and keyboard review reached both ends. Reload restored ply 3 including en passant and unchanged save.'
    },
    'Reuse history nodes and mark current ply',
  )
  let link
  await step(
    'Replay export',
    'Share replay|Replay URL field|Copy replay',
    'Produce a shareable, credential-free fragment and copy its exact value.',
    async () => {
      await act('share')
      await click('#link')
      link = await q('#link').inputValue()
      expect.ok(link.startsWith(origin + '/#4o6s.'))
      await act('copy')
      await q('dialog').waitFor({ state: 'hidden' })
      expect.ok(await p.evaluate((t) => navigator.clipboard.readText().then((c) => c === t), link))
      return 'The same-origin replay fragment matched the browser clipboard. The dialog closed.'
    },
    'Ignore clipboard completions belonging to an older dialog',
  )
  await step(
    'Replay import',
    'Open a replay|Replay code input|Open replay submit|Enter submit|Browser Back|Browser Forward|Direct replay URL',
    'Reject invalid or excessive input. Open valid replay without replacing saved play. Restore via history.',
    async () => {
      const hash = (await saved('game')).hash
      await act('settings')
      await act('import')
      const input = q('#openReplay')
      expect.ok(await q('#openReplay:focus').count())
      await input.fill('bad'.repeat(2000))
      expect.equal((await input.inputValue()).length, 4096)
      await act('loadReplay')
      expect.match(await q('dialog [role=alert]').innerText(), /invalid/i)
      await input.fill('<b>invalid replay</b>#4o6s.')
      await act('loadReplay')
      expect.match(await q('dialog [role=alert]').innerText(), /invalid/i)
      expect.equal(await q('dialog [role=alert] b').count(), 0)
      expect.equal((await saved('game')).hash, hash)
      await input.fill(link)
      await input.press('Enter')
      await q('[data-act=continue]').waitFor()
      expect.ok(p.url() === link)
      await p.goBack()
      await q('[data-act=new]').waitFor()
      await p.goForward()
      await q('[data-act=continue]').waitFor()
      await p.reload()
      expect.equal(await p.locator('.move').count(), 3)
      expect.equal((await saved('game')).hash, hash)
      return 'Invalid entry left save intact. Three moves loaded from the copied URL and survived Back, Forward and reload.'
    },
    'Bound input, support Enter and update browser history on successful import',
  )
  await step(
    'Replay',
    'Watch replay|Pause replay|Resume from review|Stop replay on dialog|Stop at last move',
    'Advance only on request, respect manual controls and leave the local game untouched.',
    async () => {
      const hash = (await saved('game')).hash
      const watch = q('#actions [data-act=watch]')
      const current = (ply) => q('.move.current[data-index="' + ply + '"]').waitFor()
      await watch.click()
      expect.equal(await q('.move.current').count(), 0)
      await current(1)
      expect.equal(await watch.innerText(), 'Pause')
      await watch.click()
      expect.equal(await watch.innerText(), 'Watch')
      await p.waitForTimeout(1500)
      await current(1)
      await watch.click()
      await act('next')
      await current(2)
      expect.equal(await watch.innerText(), 'Watch')
      await watch.click()
      await act('settings')
      await p.keyboard.press('Escape')
      expect.equal(await watch.innerText(), 'Watch')
      await current(2)
      await watch.click()
      await current(3)
      expect.equal(await watch.innerText(), 'Watch')
      expect.equal((await saved('game')).hash, hash)
      return 'Playback restarted from the opening, paused on command, manual navigation and settings, and stopped after three moves.'
    },
  )
  await step(
    'Replay',
    'Play from here|Confirm continuation|Back to game',
    'Require confirmation before replacing an ongoing game. Continue at selected position.',
    async () => {
      await click('#actions [data-act=play]')
      await p.goto(link)
      await q('[data-act=continue]').waitFor()
      await act('prev')
      await act('continue')
      await act('confirmContinue')
      expect.equal((await saved('game')).opponent, 'local')
      await p.reload()
      expect.equal(await p.locator('.move').count(), 2)
      expect.ok(p.url() === origin + '/')
      return 'Returning worked. Confirmed continuation created a local two-ply save without a stale fragment.'
    },
  )
  await step(
    'Replay',
    'Clipboard denied fallback|Malformed URL recovery',
    'Provide manual copying when denied, preserve the local game for a broken URL.',
    async () => {
      await p.evaluate(() => {
        Object.defineProperty(navigator, 'clipboard', {
          value: { writeText: () => Promise.reject(new Error()) },
        })
        document.execCommand = () => false
      })
      await act('share')
      await act('copy')
      expect.match(await q('[role=alert]').innerText(), /manually/)
      expect.ok(await q('#link').evaluate((e) => e.selectionEnd - e.selectionStart === e.value.length))
      await act('close')
      await p.goto(origin + '/#invalid')
      await p.waitForFunction(() => !location.hash)
      expect.equal(await p.locator('.move').count(), 2)
      return 'Controlled denial left the full URL selected. Invalid fragment cleared and preserved both moves.'
    },
    'Retain selection on failure, clear invalid routes',
  )
}
async function resilience() {
  await step(
    'Local storage',
    'Quota recovery|Unavailable storage',
    'Continue play, warn on failed writes and clear the warning after a successful retry.',
    async () => {
      const p = await newPage()
      const { act, click, square } = harness(p)
      await act('new')
      await click('[data-val=local]')
      await act('start')
      await p.evaluate(() => {
        Storage.prototype.setItem = () => {
          throw new DOMException('full', 'QuotaExceededError')
        }
      })
      await square('a2')
      await square('a3')
      await p.locator('#saveWarning').waitFor()
      expect.equal(await p.locator('.move').count(), 1)

      await p.reload()
      expect.equal(await p.locator('.move').count(), 0)
      await p.evaluate(() => {
        window.testStorage = window.localStorage
        Object.defineProperty(window, 'localStorage', {
          configurable: true,
          get() {
            throw new DOMException('denied', 'SecurityError')
          },
        })
      })
      await act('audio')
      expect.ok(await p.locator('#saveWarning').isVisible())
      await p.evaluate(() => {
        delete window.localStorage
        Object.defineProperty(window, 'localStorage', { value: window.testStorage })
      })
      await act('audio')
      expect.ok(await p.locator('#saveWarning').isHidden())
      await p.context().close()
      return 'In-memory move worked with a quota warning. Last durable game survived. Settings warning cleared on a subsequent successful write.'
    },
    'Check every save and surface failures',
  )
  await step(
    'Local storage',
    'Cross-tab save protection',
    'An older board must not silently overwrite the other tab’s moves.',
    async () => {
      const p = await newPage()
      const { act, click, square } = harness(p)
      await act('new')
      await click('[data-val=local]')
      await act('start')
      const other = await p.context().newPage()
      await other.goto(origin)
      await square('a2')
      await square('a3')
      await other.locator('#saveConflict').waitFor({ timeout: 5000 })
      await harness(other).square('b2')
      await harness(other).square('b3')
      expect.ok(await other.locator('.sq[aria-label^="b3 White pawn"]').count())
      await other.reload()
      expect.ok(await other.locator('.sq[aria-label^="a3 White pawn"]').count())
      expect.ok(await other.locator('#saveConflict').isHidden())
      await p.context().close()
      return 'The second tab warned and played in memory. Reload restored the first tab’s a3 move, preserving the saved game.'
    },
    'Check for changed saves on storage events and before writing',
  )
  await step(
    'Online storage',
    'Temporary seat warning',
    'Warn before relying on a same-tab seat when persistent storage is unavailable.',
    async () => {
      const p = await newPage()
      const { act } = harness(p)
      await p.evaluate(() => {
        Storage.prototype.setItem = () => {
          throw new DOMException('full', 'QuotaExceededError')
        }
      })
      await act('online')
      await act('createInvite')
      await p.locator('dialog [data-invite]').waitFor()
      expect.match(await p.locator('dialog').innerText(), /seat is temporary/)
      await act('close')
      expect.ok(await p.locator('#seatWarning').isVisible())
      await act('cancelInvite')
      await p.locator('[data-act=new]').first().waitFor()
      expect.ok(await p.locator('#seatWarning').isHidden())
      await p.context().close()
      return 'Waiting dialog and board warned of temporary access. Cancelling the disposable invitation cleared the warning.'
    },
    'Detect memory-only seats without exposing tokens',
  )
  await step(
    'Computer',
    'Stalled worker recovery|Cancel queued move|Malformed worker reply recovery',
    'Provide a legal reply when a worker hangs or returns invalid data. A cancelled premove must stay cancelled.',
    async () => {
      const p = await newPage()
      const { act, square } = harness(p)
      await p.evaluate(() => {
        window.Worker = class {
          postMessage() {}
          terminate() {}
        }
      })
      await square('a2')
      await square('a3')
      await square('b2')
      await square('b3')
      await act('cancelQueue')
      await p.locator('.move').nth(1).waitFor({ timeout: 12000 })
      expect.equal(await p.locator('.move').count(), 2)
      expect.equal(await p.locator('.queued').count(), 0)
      await act('undo')
      await p.evaluate(() => {
        window.Worker = class {
          postMessage() {
            this.onmessage({ data: {} })
          }
          terminate() {}
        }
      })
      await square('a2')
      await square('a3')
      await p.locator('.move').nth(1).waitFor()
      await p.reload()
      expect.equal(await p.locator('.move').count(), 2)
      await p.context().close()
      return 'Both controlled worker failures produced one reply. Cancel prevented a third ply. Reload retained the two valid moves.'
    },
    'Six-second watchdog, response validation and local fallback',
  )
  for (const [width, height] of [
    [375, 812],
    [820, 1024],
  ])
    await step(
      'Touch ' + width,
      'Tap selection and movement',
      'Complete a move and change a setting by touch, rotate and restore.',
      async () => {
        const p = await newPage({ viewport: { width, height }, hasTouch: true, isMobile: true })
        for (const sel of [
          '[data-act=new]',
          '[data-val=local]',
          '[data-val="7"]',
          '[data-act=start]',
          '[aria-label^="a2 "]',
          '[aria-label^="a3 "]',
          '[data-act=settings]',
          '[data-val=sage]',
          '[data-act=close]',
        ])
          await p.locator(sel).first().tap()
        await p.setViewportSize({ width: height, height: width })
        await p.reload()
        expect.equal(await p.locator('.move').count(), 1)
        expect.equal(await p.locator('#board button').count(), 49)
        expect.equal(await p.locator('body').getAttribute('data-theme'), 'sage')
        await p.context().close()
        return '7×7, one move and Sage survived orientation change and refresh.'
      },
    )
}
try {
  await step(
    'Startup',
    'Reload game link',
    'Offer a working retry when scripting is unavailable.',
    async () => {
      const p = await browser.newPage({ javaScriptEnabled: false, serviceWorkers: 'block' })
      await p.goto(origin)
      await Promise.all([p.waitForEvent('load'), p.locator('.reload-game').click()])
      expect.equal(p.url(), origin + '/')
      expect.match(await p.locator('.loading-board').innerText(), /JavaScript enabled/)
      await p.context().close()
      return 'With scripts disabled the link reloaded the same document and preserved recovery guidance.'
    },
    'Add retry in the pre-boot page',
  )
  const page = await newPage()
  await common(harness(page))
  await page.context().close()
  await resilience()
  for (const group of ['game', 'online']) {
    const run = (await import('./journey-' + group + '.mjs'))[group]
    const main = await newPage()
    await run(harness(main))
    for (const c of browser.contexts()) await c.close()
  }
  // Compare real browser activations with the command dispatch table.
  // Installation is exercised separately with service workers enabled.
  const cases = [...readFileSync('src/main.ts', 'utf8').matchAll(/case '([A-Za-z]+)'/g)].map((m) => m[1])
  for (const name of [...cases, 'online', 'onlineFromNew', 'resume', 'retryRoom', 'createInvite'])
    if (name !== 'install') expect.ok(observed.has(name), 'Unexercised action ' + name)
  expect.deepEqual(statusCounts, { 404: 4, 503: 2 })
  expect.deepEqual(problems, [])
  if (process.argv[2])
    writeFileSync(
      process.argv[2],
      JSON.stringify({ records, observed: [...observed].sort(), statusCounts }, null, 2) + '\n',
    )
  console.log(
    'Verified',
    records.length,
    'interaction paths across',
    new Set(records.map((r) => r.area)).size,
    'areas. Observed',
    observed.size,
    'button identifiers. HTTP error fixtures:',
    statusCounts,
  )
} catch (error) {
  console.error(
    'Journey failed at',
    current,
    error.name,
    error.stack?.split('\n').find((s) => s.includes('at ') && s.includes('.mjs:')),
    problems,
  )
  process.exitCode = 1
} finally {
  await close()
}
