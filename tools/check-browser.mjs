// Intercept every web request. No real domain, account, network listener or user profile is used.
import { chromium } from 'playwright-core'
import { existsSync, readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { localDatabase } from '../server/local.ts'
import worker from '../worker-dist/server/index.js'
import assert from 'node:assert/strict'
const offline = readFileSync(process.argv[2] || 'one-knight.html', 'utf8')
const host = 'https://game.invalid'
const executablePath = ['/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(
  (path) => existsSync(path),
)
if (!executablePath) throw Error('The release tests need Chrome or Chromium on Linux')
const sql = new DatabaseSync(':memory:')
const db = localDatabase(sql)
const browser = await chromium.launch({ executablePath, headless: true })
let errors = 0,
  external = 0,
  refusals = 0
const context = async (url, width) => {
  const ctx = await browser.newContext({ viewport: { width, height: 850 }, serviceWorkers: 'block' })
  await ctx.route('**/*', async (route) => {
    const request = route.request(),
      u = new URL(request.url())
    if (u.origin !== host) {
      external++
      return route.abort()
    }
    const headers = await request.allHeaders()
    if (u.pathname === '/api/room' && headers.referer)
      assert.ok(headers.referer === host + '/', 'Room request disclosed the referring path or query')
    const init = { method: request.method(), headers, body: request.postDataBuffer() || undefined }
    const response = await worker.fetch(new Request(u.href, init), { DB: db })
    if (response.status >= 400) refusals++
    return route.fulfill({
      status: response.status,
      headers: Object.fromEntries(response.headers),
      body: Buffer.from(await response.arrayBuffer()),
    })
  })
  const p = await ctx.newPage()
  p.setDefaultTimeout(10000)
  p.on('pageerror', () => errors++)
  await p.addInitScript(() => {
    window.policyViolations = []
    document.addEventListener('securitypolicyviolation', (e) =>
      window.policyViolations.push(e.effectiveDirective),
    )
  })
  if (url) await p.goto(url)
  else {
    await ctx.setOffline(true)
    await p.evaluate(() => {
      window.policyViolations = []
      document.addEventListener('securitypolicyviolation', (e) =>
        window.policyViolations.push(e.effectiveDirective),
      )
    })
    await p.setContent(offline)
  }
  await p.locator('.sq').first().waitFor()
  return p
}
const press = (p, action) =>
  p
    .locator('[data-act="' + action + '"]:visible')
    .first()
    .click()
const move = async (p, a, b) => {
  for (const square of [a, b])
    await p
      .locator('[aria-label^="' + square + ' "]')
      .first()
      .click()
}
const noErrors = async (p) => {
  const directives = await p.evaluate(() => window.policyViolations)
  assert.deepEqual(directives, [])
  assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
}
try {
  const a = await context(host + '/?source=private-test', 1280)
  await move(a, 'a2', 'a3')
  await a.locator('.move').nth(1).waitFor()
  await noErrors(a)
  await a.locator('#actions [data-act=online]').click()
  await a.locator('[data-val="8"]').click()
  await a.locator('[data-option=clock][data-val=custom]').click()
  await a.selectOption('#clock-minutes', '7')
  await a.selectOption('#clock-increment', '4')
  await a.locator('[data-val="w"]').click()
  await press(a, 'privacy')
  await a.locator('#privacy button').click()
  await a.locator('#privacy').waitFor({ state: 'detached' })
  assert.equal(sql.prepare('SELECT COUNT(*) AS count FROM matches').get().count, 0)
  assert.equal(await a.inputValue('#clock-minutes'), '7')
  assert.equal(await a.inputValue('#clock-increment'), '4')
  await press(a, 'createInvite')
  const link = await a.locator('dialog[open] input[data-invite]').inputValue()
  assert.ok(new RegExp('^https://game[.]invalid/#room=[a-f0-9]{32}$').test(link))
  assert.match(await a.innerText('.room-details'), /7 \+ 4/)
  const b = await context(link, 375)
  assert.match(await b.innerText('.room-details'), /7 \+ 4/)
  assert.match(await b.innerText('dialog'), /7 min each, plus 4 sec per move. Starts when you join/)
  assert.equal(await b.locator('[data-option=clock], .time-custom').count(), 0)
  await press(b, 'privacy')
  assert.ok(await b.locator('#privacy').evaluate(el => !el.textContent.includes(location.hash.slice(6))))
  await b.keyboard.press('Escape')
  await b.locator('#privacy').waitFor({ state: 'detached' })
  assert.ok(await b.evaluate(() => !Object.keys(localStorage).some(k => k.startsWith('knight-v1-seat-'))))
  assert.ok(await a.locator('dialog[open] input[data-invite]').isVisible())
  await press(b, 'join')
  await a.locator('dialog[open]').waitFor({ state: 'hidden' })
  for (const player of [a, b]) {
    await player.locator('[data-clock=w].ticking').waitFor()
    assert.equal(await player.textContent('[data-clock=b]'), '7:00')
  }
  await move(b, 'g8', 'f6')
  assert.equal(await b.locator('.sq.queued').count(), 2)
  await b.keyboard.press('Escape')
  assert.equal(await b.locator('.sq.queued').count(), 0)
  await move(b, 'e7', 'e5')
  await press(b, 'cancelQueue')
  assert.equal(await b.locator('.sq.queued').count(), 0)
  await b.locator('[aria-label^="e7 "]').dragTo(b.locator('[aria-label^="e5 "]'))
  assert.equal(await b.locator('.sq.queued').count(), 2)
  await move(a, 'a1', 'b3')
  await b.locator('.move').first().waitFor()
  assert.equal(await b.locator('#opponent .badge').textContent(), 'Jump used')
  await b.locator('.move').nth(1).waitFor()
  assert.equal(await b.locator('.sq.queued').count(), 0)
  await a.locator('.move').nth(1).waitFor()
  await b.reload()
  await b.locator('.move').nth(1).waitFor()
  assert.equal(await b.locator('#board button').first().getAttribute('data-sq'), '63')
  await noErrors(a)
  await noErrors(b)
  assert.match(await b.innerText('.room-summary'), /7 \+ 4/)
  await move(b, 'e7', 'e6')
  assert.equal(await b.locator('.sq.queued').count(), 0)
  await move(b, 'd7', 'e6')
  await move(a, 'g1', 'f3')
  await b.locator('.move').nth(2).waitFor()
  assert.equal(await b.locator('.sq.queued').count(), 0)
  assert.equal(await b.locator('.move').count(), 3)
  await a.context().close()
  await b.context().close()
  // In a classic game White can queue exd6 before Black commits ...d5.
  // First cancel by right-click, then requeue and verify both seats agree.
  const white = await context(host + '/', 1280)
  await white.locator('#actions [data-act=online]').click()
  await white.locator('[data-val="8"]').click()
  await white.selectOption('#variant', 'plain')
  await white.locator('[data-val="w"]').click()
  await press(white, 'createInvite')
  const black = await context(await white.locator('input[data-invite]').inputValue(), 375)
  await press(black, 'join')
  await white.locator('dialog[open]').waitFor({ state: 'hidden' })
  for (const player of [white, black]) assert.equal(await player.locator('[data-clock]').count(), 0)
  await move(white, 'e2', 'e4')
  await black.locator('.move').first().waitFor()
  await move(black, 'a7', 'a6')
  await white.locator('.move').nth(1).waitFor()
  await move(white, 'e4', 'e5')
  await white.locator('.move').nth(2).waitFor()
  await move(white, 'e5', 'd6')
  assert.equal(await white.locator('.sq.queued').count(), 2)
  await white.locator('.sq.queued').first().click({ button: 'right' })
  assert.equal(await white.locator('.sq.queued').count(), 0)
  await move(white, 'e5', 'd6')
  assert.equal(await white.locator('.sq.queued').count(), 2)
  await black.locator('.move').nth(2).waitFor()
  await move(black, 'd7', 'd5')
  for (const client of [white, black]) {
    await client.locator('.move').nth(4).waitFor()
    assert.equal(await client.locator('.move').count(), 5)
    assert.equal(await client.locator('.sq.queued').count(), 0)
    assert.equal(await client.locator('[aria-label^="d6 White pawn"]').count(), 1)
    assert.equal(await client.locator('[aria-label^="d5 empty"]').count(), 1)
    await noErrors(client)
    await client.context().close()
  }
  const h = await context(host + '/', 1280)
  await h.locator('#actions [data-act=online]').click()
  await h.locator('[data-val="w"]').click()
  await press(h, 'createInvite')
  const j = await context(await h.locator('dialog[open] input[data-invite]').inputValue(), 390)
  await press(j, 'join')
  await h.locator('dialog[open]').waitFor({ state: 'hidden' })
  await move(h, 'b2', 'b3')
  await j.locator('.move').first().waitFor()
  await move(j, 'c5', 'c4')
  await h.locator('.move').nth(1).waitFor()
  await move(h, 'f2', 'f3')
  await h.locator('.move').nth(2).waitFor()
  await move(h, 'a1', 'b3')
  assert.equal(await h.locator('.sq.queued').count(), 2)
  await j.locator('.move').nth(2).waitFor()
  await move(j, 'c4', 'b3')
  await j.locator('.move').nth(4).waitFor()
  assert.equal(await j.locator('#opponent .badge').textContent(), 'Jump used')
  assert.equal(await j.locator('[aria-label^="b3 White rook"]').count(), 1)
  await noErrors(h)
  await noErrors(j)
  await h.context().close()
  await j.context().close()
  const shuffled = await context(host + '/', 1024)
  await shuffled.locator('#actions [data-act=online]').click()
  await shuffled.locator('[data-val="8"]').click()
  await shuffled.locator('[data-val="960"]').click()
  await shuffled.locator('[data-val="w"]').click()
  await press(shuffled, 'createInvite')
  const joiner = await context(await shuffled.locator('input[data-invite]').inputValue(), 375)
  await joiner.locator('dialog[open] .room-details').waitFor()
  const seed = await shuffled.locator('dialog[open] .room-details').textContent()
  assert.match(seed, /Chess960 #\d+/)
  assert.equal(
    (await joiner.locator('dialog[open] .room-details').textContent()).match(/Chess960 #\d+/)[0],
    seed.match(/Chess960 #\d+/)[0],
  )
  await press(joiner, 'join')
  await shuffled.locator('dialog[open]').waitFor({ state: 'hidden' })
  const lineup = (p) =>
    p.locator('.sq').evaluateAll((cells) => cells.map((c) => c.getAttribute('aria-label')).sort())
  assert.deepEqual(await lineup(shuffled), await lineup(joiner))
  await noErrors(joiner)
  await shuffled.context().close()
  await joiner.context().close()
  const file = await context(null, 390)
  await move(file, 'a2', 'a3')
  await file.locator('.move').nth(1).waitFor()
  await press(file, 'new')
  await file.locator('[data-val="local"]').click()
  await press(file, 'start')
  for (const code of ['b2b3', 'c5c4', 'f2f3', 'c4b3', 'a1b3'])
    await move(file, code.slice(0, 2), code.slice(2))
  assert.equal(await file.locator('[aria-label^="b3 White rook"]').count(), 1)
  await press(file, 'undo')
  assert.equal(await file.locator('[aria-label^="b3 Black pawn"]').count(), 1)
  assert.equal(await file.locator('#player .badge').textContent(), 'Jump ready')
  await press(file, 'new')
  await file.locator('[data-val="7"]').click()
  await press(file, 'start')
  assert.equal(await file.locator('.sq [href="#piece-N"]').count(), 2)
  await press(file, 'new')
  await file.locator('[data-val="8"]').click()
  await file.locator('[data-val="960"]').click()
  await press(file, 'start')
  assert.equal(await file.locator('.sq [href="#piece-N"]').count(), 4)
  assert.match(await file.locator('#hero h2').textContent(), /Chess960/)
  await press(file, 'new')
  await file.locator('[data-val="standard"]').click()
  await file.locator('[data-val="bot"]').click()
  await file.locator('[data-val="b"]').click()
  // Queue synchronously during the real worker's first turn, independent of CI speed.
  const marked = await file.evaluate(() => {
    document.querySelector('[data-act="start"]').click()
    for (const sq of ['g8', 'f6']) document.querySelector('[aria-label^="' + sq + ' "]').click()
    return document.querySelectorAll('.sq.queued').length
  })
  assert.equal(marked, 2)
  await file.locator('.move').nth(1).waitFor()
  assert.equal(await file.locator('.sq.queued').count(), 0)
  assert.match(await file.locator('.move').nth(1).textContent(), /Nf6/)
  await noErrors(file)
  assert.deepEqual({ errors, external, refusals }, { errors: 0, external: 0, refusals: 0 })
  console.log(
    'Isolated Chromium passed. Web CSP, SRI, bot reply, invite, two seats, refresh, premove, conditional recapture, right-click cancellation, online en passant, undo, 7×7, Chess960 and offline game. No unexpected requests.',
  )
} catch (error) {
  console.error(
    'Isolated browser check failed',
    error.name,
    error.stack?.split('\n').find((line) => line.includes('check-browser.mjs:')),
    { errors, external, refusals },
  )
  for (const ctx of browser.contexts())
    for (const p of ctx.pages()) {
      try {
        console.error(
          await p.evaluate(() => ({
            directives: window.policyViolations,
            dialog: document.querySelector('dialog[open] #title')?.textContent,
            squares: document.querySelectorAll('.sq').length,
            moves: document.querySelectorAll('.move').length,
          })),
        )
      } catch {}
    }
  process.exitCode = 1
} finally {
  await browser.close()
  sql.close()
}
