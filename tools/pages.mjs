import { copyFileSync, cpSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { checkAssets } from './assets.mjs'
import { writeWebPages } from './static.mjs'
import { createHash } from 'node:crypto'

const root = fileURLToPath(new URL('../', import.meta.url))
const output = join(root, 'pages-dist')
checkAssets(join(root, 'pages'), true)
cpSync(join(root, 'pages'), output, { recursive: true })
copyFileSync(join(root, 'THIRD_PARTY.md'), join(output, 'THIRD_PARTY.md'))
const index = join(output, 'index.html')
const html = readFileSync(index, 'utf8')
  .replace(
    '</head>',
    `  <link rel="manifest" href="./manifest.webmanifest" />
    <link rel="apple-touch-icon" sizes="180x180" href="./icons/knight-180.png" />
    <meta name="apple-mobile-web-app-title" content="Rankshift" />
    <meta name="mobile-web-app-capable" content="yes" />
    <meta name="apple-mobile-web-app-capable" content="yes" />
  </head>`,
  )
  .replace(
    '<a href="" class="reload-game">Reload game</a>',
    '$& · <a href="./privacy.html" rel="privacy-policy">Privacy policy</a>',
  )
checkAssets(output)
writeWebPages(output, html)
const template = readFileSync(new URL('./service-worker.js', import.meta.url), 'utf8')
const digest = createHash('sha256').update(template)
const files = ['./']
for (const path of checkAssets(output)) {
  // Some hosts redirect .html paths. Keep redirects blocked during install.
  // The policy is already available offline in the game's Settings.
  if (path === 'sw.js' || path === 'privacy.html') continue
  digest.update(path).update(readFileSync(join(output, path)))
  if (path !== '_headers' && path !== 'index.html') files.push('./' + path)
}
const version = digest.digest('hex').slice(0, 16)
writeFileSync(
  join(output, 'sw.js'),
  template.replace('__VERSION__', version).replace('__FILES__', JSON.stringify(files.sort())),
)
console.log('Pages release', version, 'with', files.length, 'offline resources')
