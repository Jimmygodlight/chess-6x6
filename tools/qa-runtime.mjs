// Production web files, synthetic SQLite and a loopback-only HTTP origin.
// No application credentials or configured database paths are inherited.
import { chromium } from 'playwright-core'
import { existsSync } from 'node:fs'
import { spawn } from 'node:child_process'
import { createServer } from 'node:net'
import { once } from 'node:events'
import { resolve } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
export async function lab(root = process.cwd()) {
  const path = ['/usr/bin/chromium', '/usr/bin/google-chrome', '/usr/bin/chromium-browser'].find(
    existsSync,
  )
  const browser = await chromium.launch({ executablePath: path, headless: true })
  const probe = createServer()
  probe.listen(0, '127.0.0.1')
  await once(probe, 'listening')
  const port = probe.address().port
  await new Promise((done) => probe.close(done))
  const origin = 'http://127.0.0.1:' + port
  const child = spawn(process.execPath, ['server/local.ts', 'pages-dist'], {
    cwd: resolve(root),
    env: { PORT: String(port), PATH: process.env.PATH },
    stdio: 'ignore',
  })
  async function close() {
    try {
      await browser.close()
    } finally {
      if (child.exitCode === null) child.kill()
    }
  }
  for (let i = 0; i < 100; i++) {
    if (child.exitCode !== null) break
    try {
      const r = await fetch(origin, { signal: AbortSignal.timeout(1000), redirect: 'error' })
      if (r.ok && (await r.text()).includes('Rankshift')) return { browser, origin, close }
    } catch {}
    await sleep(75)
  }
  await close()
  throw Error('Isolated HTTP server failed to start.')
}
