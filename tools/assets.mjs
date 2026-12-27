import { createHash } from 'node:crypto'
import { lstatSync, readFileSync, readdirSync } from 'node:fs'
import { join, relative } from 'node:path'

// Anything new needs review before it can become public or enter the PWA cache.
const staticFiles = new Set([
  'manifest.webmanifest',
  '_headers',
  'icons/knight-180.png',
  'icons/knight-192.png',
  'icons/knight-512.png',
  'icons/maskable.png',
])
const generatedFiles = new Set(['index.html', 'privacy.html', 'THIRD_PARTY.md', 'sw.js'])
const webAssets =
  /^assets\/(?:(?:dm-sans|outfit)-latin-wght-normal-[\w-]+\.woff2|index-[\w-]+\.(?:js|css)|mark-[\w-]+\.svg|(?:move|jump|capture|check|mate)-[\w-]+\.wav)$/
export function checkAssets(root, inputs = false) {
  const entries = []
  if (lstatSync(root).isSymbolicLink()) throw Error('Unexpected asset symlink')
  let bytes = 0
  for (const e of readdirSync(root, { recursive: true, withFileTypes: true })) {
    const fn = join(e.parentPath, e.name)
    const path = relative(root, fn).replaceAll('\\', '/')
    if (e.isDirectory() && (path === 'icons' || (!inputs && path === 'assets'))) continue
    if (
      !e.isFile() ||
      (!staticFiles.has(path) && (inputs || !(webAssets.test(path) || generatedFiles.has(path))))
    )
      throw Error('Unexpected public asset. Release stopped.')
    bytes += lstatSync(fn).size
    if (bytes > 2 * 1024 * 1024) throw Error('Public asset budget exceeded')
    entries.push(path)
  }
  if ([...staticFiles].some((p) => !entries.includes(p))) throw Error('Missing PWA asset')
  return entries.sort()
}

export function integrity(bytes) {
  return 'sha384-' + createHash('sha384').update(bytes).digest('base64')
}

// A CI-only marker checks that Vite configuration doesn't leak environment
// values. Check before packaging the standalone, Pages or multiplayer build.
export function checkPublicOutput(content) {
  if (content.includes('VITE_TEST_MARKER_SHOULD_NEVER_SHIP') || content.includes('sourceMappingURL='))
    throw Error('Unexpected environment marker or source map in public build')
}

export function protectEntry(html, root) {
  checkPublicOutput(html)
  let count = 0
  const result = html.replace(
    /<(?:script|link)\b[^>]*(?:href|src)="\.\/(assets\/[^"]+\.(?:js|css))"[^>]*>/g,
    (tag, path) => {
      if (!webAssets.test(path) || tag.includes('integrity=')) throw Error('Unexpected entry resource')
      count++
      const bytes = readFileSync(join(root, path))
      checkPublicOutput(bytes)
      const digest = integrity(bytes)
      return tag.replace(/^<(script|link)/, '<$1 integrity="' + digest + '"')
    },
  )
  if (count !== 2) throw Error('Expected one game script and one stylesheet')
  return result
}
