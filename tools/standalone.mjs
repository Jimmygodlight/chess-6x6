// After npm run build:local, run node tools/standalone.mjs [output.html].
// Vite emits a single module for this game, including the inline bot worker.
import { readFileSync, writeFileSync } from 'node:fs'
import { integrity } from './assets.mjs'
import { extname } from 'node:path'

const dist = new URL('../dist/', import.meta.url)
const index = new URL('index.html', dist)
const output = process.argv[2] || 'one-knight.html'
const mime = {
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.svg': 'image/svg+xml',
  '.webp': 'image/webp',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.ico': 'image/x-icon',
}

function local(ref, base) {
  const url = ref.startsWith('/') ? new URL(ref.slice(1), dist) : new URL(ref, base)
  if (!url.href.startsWith(dist.href)) throw new Error(`Expected a local build asset: ${ref}`)
  return url
}

function embed(ref, base) {
  if (/^(?:data:|#)/i.test(ref)) return ref
  const url = local(ref, base)
  const type = mime[extname(url.pathname).toLowerCase()]
  if (!type) throw new Error(`Unsupported asset: ${ref}`)
  return `data:${type};base64,${readFileSync(url).toString('base64')}${url.hash}`
}

function stylesheet(ref) {
  const file = local(ref, index)
  const css = readFileSync(file, 'utf8').replace(
    /url\(\s*(?:"([^"]*)"|'([^']*)'|([^)]*?))\s*\)/gi,
    (match, double, single, bare) => {
      const path = double ?? single ?? bare
      if (/^(?:data:|#)/i.test(path)) return match
      return `url("${embed(path, file)}")`
    },
  )
  return `<style>${css.replace(/<\/style/gi, '<\\/style')}</style>`
}

function script(ref) {
  const file = local(ref, index)
  // Vite's relative base generates new URL(..., import.meta.url) for images
  // above the inline size threshold. Smaller SVGs are already data URLs.
  const js = readFileSync(file, 'utf8').replace(
    /new URL\(\s*(["'`])([^"'`]+)\1\s*,\s*import\.meta\.url\s*\)/g,
    (match, _, path) => (/^data:/i.test(path) ? match : `new URL("${embed(path, file)}")`),
  )
  return `<script type="module">${js.replace(/<\/script/gi, '<\\/script')}</script>`
}

const notices = readFileSync(new URL('../THIRD_PARTY.md', import.meta.url), 'utf8')
const source = readFileSync(index, 'utf8')
if (!/<script\b[^>]*\bsrc="/i.test(source) || /rel="modulepreload"/i.test(source)) {
  throw new Error('Expected a single bundled Vite entry. Check the production build.')
}
const embedded = source
  .replace(/<link\b[^>]*\bhref="([^"]+)"[^>]*>/gi, (tag, ref) => {
    if (tag.includes('rel="stylesheet"')) return stylesheet(ref)
    if (tag.includes('rel="icon"')) return tag.replace(ref, () => embed(ref, index))
    throw new Error(`Unhandled link in build: ${tag}`)
  })
  .replace(/<script\b[^>]*\bsrc="([^"]+)"[^>]*>\s*<\/script>/gi, (_, ref) => script(ref))
  .replace(
    '</body>',
    () => `<script type="text/plain" id="third-party-notices">\n${notices}</script>\n  </body>`,
  )

// Hash the exact embedded script and stylesheet, so this file still works
// without an origin and grants no network, inline event or eval permission.
const digest = (pattern) => integrity(embedded.match(pattern)[1].replaceAll('\r\n', '\n'))
const js = digest(/<script type="module">([\s\S]*?)<\/script>/)
const css = digest(/<style>([\s\S]*?)<\/style>/)
const policy = `default-src 'none'; base-uri 'none'; form-action 'none'; object-src 'none'; script-src '${js}'; style-src '${css}'; worker-src blob:; font-src data:; img-src data:; media-src data:`
const html = embedded.replace(
  '<head>',
  () => `<head>\n    <meta http-equiv="Content-Security-Policy" content="${policy}" />`,
)
writeFileSync(output, html)
console.log(`Wrote ${output} (${Buffer.byteLength(html)} bytes)`)
