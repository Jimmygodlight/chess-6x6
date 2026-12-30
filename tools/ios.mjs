// Refresh the Xcode resource after npm run standalone, or verify it without writing.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { puzzles } from '../src/puzzles.ts'
import { decodeReplay } from '../src/replay.ts'

const args = process.argv.slice(2)
assert.ok(
  args.every((arg) => ['--check', '--browser'].includes(arg)),
  'Use --check or --browser',
)
const verify = args.includes('--check')
const root = new URL('../', import.meta.url)
const ios = new URL('ios/', root)
const app = new URL('Rankshift/', ios)
const project = new URL('Rankshift.xcodeproj/', ios)
const packageInfo = JSON.parse(readFileSync(new URL('package.json', root)))
const board = new URL('Board.html', app)
const standalone = new URL('one-knight.html', root)
const text = (file) => readFileSync(file, 'utf8')
const requireMatch = (ok, message) => {
  if (!ok) throw new Error(message)
}
const structure = text(new URL('project.pbxproj', project))
const scheme = text(new URL('xcshareddata/xcschemes/Rankshift.xcscheme', project))
const info = text(new URL('Info.plist', app))
const manifest = text(new URL('PrivacyInfo.xcprivacy', app))
const bridge = text(new URL('NativeBridge.js', app))

const objects = new Set(Array.from(structure.matchAll(/^\t\t([A-F0-9]{24})\b/gm), (hit) => hit[1]))
for (const [id] of structure.matchAll(/\b[A-F0-9]{24}\b/g))
  requireMatch(objects.has(id), 'Unresolved project reference')
const target = structure.match(/([A-F0-9]{24}) [^\n]+\{\n\s+isa = PBXNativeTarget;/)?.[1]
requireMatch(
  target && scheme.includes('BlueprintIdentifier="' + target + '"'),
  'Missing shared app scheme',
)
for (const [file, phase] of Object.entries({
  'RankshiftApp.swift': 'Sources',
  'GameBoard.swift': 'Sources',
  'ReplayLibrary.swift': 'Sources',
  'Board.html': 'Resources',
  'NativeBridge.js': 'Resources',
  'PrivacyInfo.xcprivacy': 'Resources',
  'Assets.xcassets': 'Resources',
})) {
  requireMatch(file === 'Board.html' || existsSync(new URL(file, app)), 'Missing ' + file)
  requireMatch(structure.split(file + ' in ' + phase).length === 3, 'Missing build phase for ' + file)
}
for (const setting of [
  'PRODUCT_BUNDLE_IDENTIFIER = com.jimmygodlight.rankshiftchess;',
  'MARKETING_VERSION = ' + packageInfo.version + ';',
  'INFOPLIST_FILE = Rankshift/Info.plist;',
  'CURRENT_PROJECT_VERSION = 7;',
])
  requireMatch(structure.split(setting).length === 3, 'Check iOS target settings')
requireMatch(
  info.includes('<string>Rankshift Chess</string>') &&
    info.includes('com.jimmygodlight.rankshiftchess.replay') &&
    manifest.includes('CA92.1') &&
    manifest.includes('NSPrivacyTracking</key><false/>') &&
    manifest.includes('NSPrivacyTrackingDomains</key><array/>') &&
    manifest.includes('NSPrivacyCollectedDataTypes</key><array/>'),
  'Check app metadata',
)

const icon = readFileSync(new URL('Assets.xcassets/AppIcon.appiconset/AppIcon.png', app))
requireMatch(
  icon.toString('hex', 0, 8) === '89504e470d0a1a0a' &&
    icon.readUInt32BE(16) === 1024 &&
    icon.readUInt32BE(20) === 1024 &&
    icon[24] === 8 &&
    icon[25] === 2,
  'Expected 1024 px RGB app icon',
)
const library = text(new URL('ReplayLibrary.swift', app))
const nativePattern = new RegExp(library.match(/let pattern = #"(.*)"#/)[1])
for (const code of [
  '#1o.Ny',
  '#2p.',
  '#3n7.',
  '#3o8._u',
  '#4o6s.',
  '#4n7s.',
  '#4p8s.',
  '#4o8r000.',
  '#4o8r518.',
  '#4p8r959.',
]) {
  requireMatch(nativePattern.test(code) && decodeReplay(code), 'Replay format mismatch for ' + code)
}
for (const code of ['#room=abc', '#4o8r960.', '#4o8r1.', '#4o7r100.', '#3o8..'])
  requireMatch(!nativePattern.test(code), 'Expected invalid replay header to be rejected')

const hasBuild = existsSync(standalone)
requireMatch(hasBuild || verify, 'Run npm run standalone first.')
const bytes = readFileSync(hasBuild ? standalone : board)
const html = bytes.toString('utf8')
const policy = html.match(/<meta http-equiv="Content-Security-Policy" content="([^"]+)"/)?.[1]
const hash = (body) => createHash('sha384').update(body.replaceAll('\r\n', '\n')).digest('base64')
const script = html.match(/<script type="module">([\s\S]*?)<\/script>/)?.[1]
const style = html.match(/<style>([\s\S]*?)<\/style>/)?.[1]
requireMatch(
  script &&
    style &&
    policy ===
      "default-src 'none'; base-uri 'none'; form-action 'none'; object-src 'none'; script-src 'sha384-" +
        hash(script) +
        "'; style-src 'sha384-" +
        hash(style) +
        "'; worker-src blob:; font-src data:; img-src data:; media-src data:",
  'Offline policy or asset hash mismatch',
)
for (const term of [
  'Rankshift Chess',
  'id="board"',
  'id="link"',
  'id="announce"',
  'id="dialog"',
  'data-act="import"',
  'loadReplay',
  'new Worker(',
  'data:font/woff2',
  'third-party-notices',
])
  requireMatch(html.includes(term), 'Missing game support for ' + term)
requireMatch(
  !/\/api\/room|navigator\.serviceWorker|<script[^>]+\bsrc=/i.test(html),
  'Expected offline board only',
)

if (!verify) writeFileSync(board, bytes)
requireMatch(
  readFileSync(board).equals(bytes),
  'Stale iOS board. Run node tools/ios.mjs and include Board.html.',
)
console.log(
  'Rankshift iOS project, replay headers, icon and offline board verified.',
  hasBuild ? 'Exact standalone match.' : 'Bundled resource only.',
)

if (args.includes('--browser')) {
  // The bridge is exercised against the real game with simulated native events.
  // No running server, account or external connection is used.
  const { chromium } = await import('playwright-core')
  const executablePath = [
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
  ].find(existsSync)
  const browser = await chromium.launch({ executablePath, headless: true })
  try {
    const context = await browser.newContext({ offline: true, viewport: { width: 390, height: 844 } })
    const page = await context.newPage()
    page.setDefaultTimeout(7000)
    const errors = []
    page.on('pageerror', () => errors.push('runtime error'))
    page.on('console', (message) => {
      if (message.type() === 'error') errors.push('console error')
    })
    page.on('request', (request) => {
      if (/^https?:/.test(request.url())) errors.push('unexpected network request')
    })
    await page.setContent(html)
    await page.evaluate(() => {
      window.received = []
      window.webkit = {
        messageHandlers: { rankshift: { postMessage: (event) => window.received.push(event) } },
      }
    })
    await page.evaluate(bridge)
    const move = async (coords) => {
      for (const sq of [coords.slice(0, 2), coords.slice(2)])
        await page
          .locator('#board [aria-label^="' + sq + ' "]')
          .first()
          .click()
    }
    await move('a2a3')
    await page.locator('.move').nth(1).waitFor()
    await page.locator('#history [data-act=share]').click()
    await page.waitForFunction(() => window.received.some((event) => event.type === 'share'))
    const events = await page.evaluate(() => window.received)
    requireMatch(
      events.some((event) => event.type === 'move'),
      'Missing haptic event',
    )
    const shared = events.find((event) => event.type === 'share').code
    requireMatch(
      nativePattern.test(shared) && decodeReplay(shared)?.moves.length === 2,
      'Bad native replay',
    )
    // Open the real injected control again after each resize. A new settings
    // dialog must contain exactly one keyboard-accessible library button.
    for (const [width, height] of [
      [320, 568],
      [1024, 768],
      [390, 844],
    ]) {
      await page.setViewportSize({ width, height })
      await page.locator('[data-act=settings]').click()
      await page.locator('[data-act=privacy]').click()
      assert.match(await page.innerText('#privacy .policy'), /iPhone and iPad app/)
      await page.locator('#privacy button').click()
      await page.locator('#privacy').waitFor({ state: 'detached' })
      const open = page.getByRole('button', { name: 'Replay library & haptics' })
      await open.waitFor()
      assert.equal(await open.count(), 1)
      const box = await open.boundingBox()
      assert.ok(box && box.height >= 24 && box.x >= 0 && box.x + box.width <= width)
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
      if (width === 1024) await open.press('Enter')
      else await open.click()
      assert.equal(await page.locator('dialog[open]').count(), 0)
    }
    assert.equal(
      await page.evaluate(() => window.received.filter((e) => e.type === 'library').length),
      3,
    )
    for (const code of ['#1o.Ny', '#4o8r518.', shared]) {
      await page.evaluate((input) => window.openRankshiftReplay(input), code)
      assert.match(await page.title(), /^Replay/)
      assert.equal(await page.locator('.move').count(), decodeReplay(code).moves.length)
    }
    await page.evaluate(() => window.openRankshiftReplay('#4o8s.AA'))
    await page.locator('dialog[open] [role="alert"]').waitFor()
    await page.locator('dialog [data-act=close]').click()
    await page.locator('nav [data-act=play]').click()
    assert.equal(await page.locator('.move').count(), 2)
    await page.locator('nav [data-act=puzzle]').click()
    await page.locator('[data-puzzle="0"]').click()
    await move(puzzles[0].solution)
    await page.locator('#hero [data-act=nextPuzzle]').waitFor()
    await page.locator('nav [data-act=play]').click()
    await page.locator('#actions [data-act=new]').click()
    for (const option of ['8', '960', 'local']) await page.locator('[data-val="' + option + '"]').click()
    await page.locator('[data-act=start]').click()
    await move('e2e4')
    await move('e7e5')
    await page.locator('#history [data-act=share]').click()
    const code = await page.evaluate(() => window.received.at(-1).code)
    assert.match(code, /^#4o8r[0-9]{3}\./)
    assert.equal(decodeReplay(code)?.moves.length, 2)
    assert.deepEqual(errors, [])
    console.log('Offline game and simulated native replay bridge passed.')
  } finally {
    await browser.close()
  }
}
