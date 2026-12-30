// Run after npm run multiplayer. A disposable loopback origin exercises the
// shipped assets and browser CacheStorage. No platform install is performed.
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { createServer } from 'node:http'
import { chromium } from 'playwright-core'
import worker from '../worker-dist/server/index.js'

const executablePath = ['/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(
  existsSync,
)
const browser = await chromium.launch({ executablePath, headless: true })
const issues = []
let slow = false
let update = false
const installGate = Promise.withResolvers()
const nextVersion = '0000000000000001'
const server = createServer(async (req, res) => {
  if (req.method !== 'GET' || req.url.startsWith('/api/')) {
    issues.push('unexpected API request')
    res.writeHead(404).end()
    return
  }
  const response = await worker.fetch(new Request('https://game.example' + req.url), {})
  let body = Buffer.from(await response.arrayBuffer())
  if (update && req.url === '/sw.js') {
    body = Buffer.from(
      body
        .toString()
        .replace(
          /const version = prefix \+ '[0-9a-f]{16}'/,
          "const version = prefix + '" + nextVersion + "'",
        ),
    )
  }
  if (update && req.url === '/THIRD_PARTY.md') await installGate.promise
  const serve = () => res.writeHead(response.status, Object.fromEntries(response.headers)).end(body)
  if (slow && req.url === '/') setTimeout(serve, 7000).unref()
  else serve()
})

try {
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  const origin = 'http://127.0.0.1:' + server.address().port
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } })
  context.setDefaultTimeout(12000)
  context.on('request', (req) => {
    if (/^https?:/.test(req.url()) && new URL(req.url()).origin !== origin) issues.push('external asset')
  })
  context.on('page', (page) => {
    page.on('pageerror', () => issues.push('script error'))
    page.on('console', (msg) => {
      if (msg.type() === 'error') issues.push('console error')
    })
  })
  await context.addInitScript(() => {
    // Keep browser-owned installation UI out of the lab. Exercise its event
    // contract separately, including dismissal and repeated clicks.
    window.addEventListener('beforeinstallprompt', (e) => {
      if (e.isTrusted) {
        e.preventDefault()
        e.stopImmediatePropagation()
      }
    })
  })
  const page = await context.newPage()
  const status = (client, expected) =>
    client.locator('[data-offline-status]').filter({ hasText: expected }).waitFor()
  const settings = async (client, expected = 'Ready to play offline') => {
    await client.locator('header [data-act=settings]').click()
    await status(client, expected)
  }
  const close = (client) => client.locator('dialog [data-act=close]').click()
  await page.goto(origin)
  await settings(page)
  const install = page.locator('[data-act=install]')
  await install.click()
  await page.getByRole('button', { name: 'Back to settings' }).click()
  await status(page, 'Ready to play offline')
  const cacheFiles = () =>
    page.evaluate(async () => {
      const [name] = await caches.keys()
      return (await (await caches.open(name)).keys()).map((req) => new URL(req.url).pathname).sort()
    })
  const files = await cacheFiles()
  assert.ok(files.includes('/') && files.includes('/manifest.webmanifest'))
  assert.ok(!files.includes('/privacy.html'))
  assert.ok(!files.some((name) => name.startsWith('/api/')))
  const sound = files.find((name) => name.endsWith('.wav'))
  assert.ok(sound, 'Missing audio in offline cache')
  for (const result of ['dismissed', 'accepted']) {
    await page.evaluate(() => {
      window.calls = 0
      window.dispatchEvent(
        Object.assign(new Event('beforeinstallprompt', { cancelable: true }), {
          async prompt() {
            window.calls++
          },
          userChoice: new Promise((resolve) => {
            window.finishPrompt = resolve
          }),
        }),
      )
    })
    await install.evaluate((button) => {
      button.click()
      button.click()
    })
    assert.ok(await install.isDisabled())
    assert.equal(await page.evaluate(() => window.calls), 1)
    await page.evaluate((outcome) => window.finishPrompt({ outcome }), result)
    assert.ok(await install.isEnabled())
  }
  await page.evaluate(() => window.dispatchEvent(new Event('appinstalled')))
  assert.equal(await install.count(), 0)
  await close(page)
  await settings(page)
  assert.equal(await install.count(), 0)
  await close(page)

  await context.setOffline(true)
  await page.reload()
  await settings(page)
  await page.getByRole('button', { name: 'Privacy policy' }).click()
  await page.locator('#privacy[open] .policy > h2').first().waitFor()
  await page.locator('#privacy button').click()
  await page.locator('#privacy').waitFor({ state: 'detached' })
  await close(page)
  assert.ok(
    await page.evaluate(async (path) => {
      const response = await fetch(path)
      return response.ok && (await response.blob()).size > 0
    }, sound),
  )
  for (const sq of ['a2', 'a3']) await page.locator('#board [aria-label^="' + sq + ' "]').click()
  await page.locator('.move').nth(1).waitFor()
  await page.reload()
  await page.locator('.move').nth(1).waitFor()
  const saved = await page.locator('.move').allTextContents()
  await page.locator('#actions [data-act=online]').click()
  const network = page.locator('[data-invite-status]')
  await network.filter({ hasText: /offline/i }).waitFor()
  await page.locator('[data-option=clock][data-val="3+2"]').click()
  assert.match(await network.textContent(), /reconnect/i)
  await context.setOffline(false)
  await network.filter({ hasText: 'Games are saved online' }).waitFor()
  assert.equal(await page.locator('[data-option=clock][data-val="3+2"]').getAttribute('aria-pressed'), 'true')
  await close(page)
  assert.deepEqual(await page.locator('.move').allTextContents(), saved)
  await page.evaluate(async (path) => (await caches.open((await caches.keys())[0])).delete(path), sound)
  assert.equal((await cacheFiles()).length, files.length - 1)
  await page.reload()
  await settings(page)
  assert.deepEqual(await cacheFiles(), files)
  slow = true
  const start = Date.now()
  await page.reload()
  await page.locator('.move').nth(1).waitFor()
  const elapsed = Date.now() - start
  assert.ok(elapsed < 6500, 'Cached board should beat the delayed response')
  slow = false

  // Keep one tab open before discovery and start another mid-install.
  await settings(page)
  update = true
  await page.evaluate(async () => (await navigator.serviceWorker.ready).update().then(() => true))
  await page.waitForFunction(async () => !!(await navigator.serviceWorker.ready).installing)
  const second = await context.newPage()
  await second.goto(origin)
  await second.locator('header [data-act=settings]').click()
  await second.locator('[data-offline-status]').waitFor()
  installGate.resolve()
  await page.waitForFunction(async () => !!(await navigator.serviceWorker.ready).waiting)
  await status(page, 'Close all game tabs')
  await status(second, 'Close all game tabs')
  await second.close()
  await close(page)
  await settings(page, 'Close all game tabs')
  assert.equal((await page.evaluate(() => caches.keys())).length, 2)
  await page.close()
  const next = await context.newPage()
  await next.goto(origin)
  await next.waitForFunction(async (version) => {
    const keys = await caches.keys()
    return keys.length === 1 && keys[0] === 'rankshift-chess-' + version
  }, nextVersion)
  await settings(next)
  await close(next)
  assert.deepEqual(await next.locator('.move').allTextContents(), saved)
  await context.close()
  assert.deepEqual(issues, [])
  console.log(
    'Offline Chromium passed with',
    files.length,
    'cached resources, install guidance, simulated install events, saved bot game, cache repair and release switch. Slow navigation fallback:',
    elapsed,
    'ms.',
  )
} finally {
  await browser.close()
  server.closeAllConnections()
  server.close()
}
