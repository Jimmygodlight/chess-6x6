import { copyFileSync, cpSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { checkAssets, protectEntry } from './assets.mjs'
import { createHash } from 'node:crypto'

const root = fileURLToPath(new URL('../', import.meta.url))
const output = join(root, 'pages-dist')
checkAssets(join(root, 'pages'), true)
cpSync(join(root, 'pages'), output, { recursive: true })
copyFileSync(join(root, 'THIRD_PARTY.md'), join(output, 'THIRD_PARTY.md'))
const index = join(output, 'index.html')
const html = readFileSync(index, 'utf8').replace(
  '</head>',
  `  <link rel="manifest" href="./manifest.webmanifest" />
    <link rel="apple-touch-icon" sizes="180x180" href="./icons/knight-180.png" />
    <meta name="apple-mobile-web-app-title" content="Rankshift" />
    <meta name="mobile-web-app-capable" content="yes" />
    <meta name="apple-mobile-web-app-capable" content="yes" />
  </head>`,
)
checkAssets(output)
writeFileSync(index, protectEntry(html, output))
const template = readFileSync(new URL('./service-worker.js', import.meta.url), 'utf8')
const digest = createHash('sha256').update(template)
const files = ['./']
for (const entry of readdirSync(output, { recursive: true, withFileTypes: true })) {
  if (!entry.isFile() || entry.name === 'sw.js') continue
  const path = join(entry.parentPath, entry.name)
  const relative = path.slice(output.length + 1).replaceAll('\\', '/')
  digest.update(relative).update(readFileSync(path))
  if (relative !== '_headers' && relative !== 'index.html') files.push('./' + relative)
}
const version = digest.digest('hex').slice(0, 16)
writeFileSync(
  join(output, 'sw.js'),
  template.replace('__VERSION__', version).replace('__FILES__', JSON.stringify(files.sort())),
)
console.log('Pages release', version, 'with', files.length, 'offline resources')
