import { rolldown } from 'rolldown'
import { readFileSync, mkdirSync, writeFileSync, cpSync } from 'node:fs'
import { checkAssets } from './assets.mjs'
import { extname, join } from 'node:path'

const media = {
  '.html': 'text/html; charset=utf-8',
  '.md': 'text/plain; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
  '.wav': 'audio/wav',
  '.woff2': 'font/woff2',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
}
const files = {}
for (const path of checkAssets('pages-dist')) {
  if (path === '_headers') continue
  const fn = join('pages-dist', path)
  const mime = media[extname(fn)]
  if (!mime) throw Error('No MIME type for ' + fn)
  files[fn.slice('pages-dist'.length).replaceAll('\\', '/')] = [mime, readFileSync(fn, 'base64')]
}
const out = 'worker-dist'
const build = await rolldown({ input: 'server/worker.ts' })
const { output } = await build.generate({ format: 'es', minify: false })
await build.close()
if (output.length !== 1) throw Error('Expected a single, self-contained worker.')
mkdirSync(out + '/server', { recursive: true })
writeFileSync(
  out + '/server/index.js',
  'const GAME_FILES=' + JSON.stringify(files) + ';\n' + output[0].code,
)
cpSync('drizzle', out + '/drizzle', { recursive: true })
console.log('Built multiplayer Worker with', Object.keys(files).length, 'static files')
