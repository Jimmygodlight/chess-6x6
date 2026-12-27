import { lab } from './qa-runtime.mjs'
import { resolve, join } from 'node:path'
import { readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { gzipSync } from 'node:zlib'
import { randomBytes } from 'node:crypto'
import assert from 'node:assert/strict'
const root = resolve(process.argv[2] || '.')
const { browser, origin, close } = await lab(root)
const round = (n) => Math.round(n * 1000) / 1000
const quantile = (a, q) => round([...a].sort((x, y) => x - y)[Math.ceil(a.length * q) - 1])
const results = {
  version: JSON.parse(readFileSync(join(root, 'package.json'))).version,
  chromium: browser.version(),
}
try {
  const dir = join(root, 'pages-dist', 'assets')
  const assets = readdirSync(dir).map((name) => ({ name, data: readFileSync(join(dir, name)) }))
  results.assetBytes = assets.reduce((a, b) => a + b.data.length, 0)
  results.assetGzipBytes = assets.reduce((a, b) => a + gzipSync(b.data).length, 0)
  results.jsBytes = assets.filter((e) => e.name.endsWith('.js')).reduce((a, b) => a + b.data.length, 0)
  results.workerBytes = readFileSync(join(root, 'worker-dist/server/index.js')).length
  for (const [label, width, height] of [
    ['desktop', 1366, 860],
    ['phone', 375, 812],
  ]) {
    const rows = []
    for (let n = 0; n < 5; n++) {
      const ctx = await browser.newContext({
        viewport: { width, height },
        serviceWorkers: 'block',
        hasTouch: label === 'phone',
      })
      const page = await ctx.newPage()
      const cdp = await ctx.newCDPSession(page)
      await page.addInitScript(() => {
        const m = (window.metrics = { lcp: null, cls: 0, interactions: {} })
        for (const type of ['largest-contentful-paint', 'layout-shift', 'event'])
          new PerformanceObserver((list) => {
            for (const e of list.getEntries()) {
              if (type === 'largest-contentful-paint') m.lcp = e.startTime
              if (type === 'layout-shift' && !e.hadRecentInput) m.cls += e.value
              if (type === 'event' && e.interactionId)
                m.interactions[e.interactionId] = Math.max(
                  m.interactions[e.interactionId] || 0,
                  e.duration,
                )
            }
          }).observe({ type, buffered: true, durationThreshold: 16 })
      })
      await page.goto(origin)
      await page.locator('#board .sq').first().waitFor()
      await page.evaluate(async () => {
        await document.fonts.ready
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
      })
      await page.waitForTimeout(220)
      const click = async (selector) => {
        const a = page.locator(selector).first()
        if (label === 'phone') await a.tap()
        else await a.click()
      }
      await click('[data-act=new]')
      await click('[data-val="8"]')
      await click('[data-val=local]')
      await click('[data-act=start]')
      await click('[aria-label^="e2 "]')
      await click('[aria-label^="e4 "]')
      await click('[aria-label^="d7 "]')
      await click('[aria-label^="d5 "]')
      await click('[aria-label^="e4 "]')
      await click('[aria-label^="d5 "]')
      assert.equal(await page.locator('.move').count(), 3)
      await page.waitForTimeout(350)
      const metrics = await page.evaluate(() => ({
        ...window.metrics,
        load: performance.getEntriesByType('navigation')[0].loadEventEnd,
        requests: performance.getEntriesByType('resource').length,
      }))
      const events = Object.values(metrics.interactions)
      const churn = await page.evaluate(() => {
        const t = performance.now()
        for (let i = 0; i < 24; i++) document.querySelector('[data-act=flip]').click()
        return (performance.now() - t) / 24
      })
      await cdp.send('HeapProfiler.collectGarbage')
      const heap = await cdp.send('Runtime.getHeapUsage')
      rows.push({
        lcp: metrics.lcp,
        cls: metrics.cls,
        load: round(metrics.load),
        maxInteraction: events.length ? Math.max(...events) : null,
        requests: metrics.requests,
        flipMs: round(churn),
        heapBytes: heap.usedSize,
      })
      await ctx.close()
    }
    const p75 = {}
    for (const key of Object.keys(rows[0])) {
      const v = rows.map((r) => r[key]).filter((n) => n != null)
      p75[key] = v.length ? quantile(v, 0.75) : null
    }
    results[label] = { rows, p75 }
  }
  const token = randomBytes(16).toString('hex')
  async function post(body) {
    const start = performance.now()
    const res = await fetch(origin + '/api/room', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: origin },
      body: JSON.stringify({ ...body, token }),
    })
    assert.equal(res.status, 200)
    const data = await res.json()
    return { data, elapsed: performance.now() - start }
  }
  const { data, elapsed } = await post({
    type: 'create',
    options: { size: 8, variant: 'once', clock: 'none', color: 'w' },
  })
  const values = []
  for (let n = 0; n < 30; n++) values.push((await post({ type: 'read', id: data.id })).elapsed)
  results.api = {
    create: round(elapsed),
    readP50: quantile(values, 0.5),
    readP95: quantile(values, 0.95),
  }
  const json = JSON.stringify(results, null, 2) + '\n'
  if (process.argv[3]) writeFileSync(process.argv[3], json)
  console.log(json)
} finally {
  await close()
}
