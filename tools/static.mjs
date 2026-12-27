import { copyFileSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { privacyContent } from '../src/privacy.ts'
import { checkPublicOutput, protectEntry } from './assets.mjs'

export function writeWebPages(root, html) {
  const game = protectEntry(html, root)
  const stylesheet = game.match(/<link\b[^>]*\brel="stylesheet"[^>]*>/)?.[0]
  const icon = game.match(/<link\b[^>]*\brel="icon"[^>]*>/)?.[0]
  if (!stylesheet?.includes('integrity="sha384-') || !icon?.includes('href="./assets/'))
    throw Error('Missing protected game stylesheet or local icon')
  const policy = readFileSync(new URL('../PRIVACY.md', import.meta.url), 'utf8')
  const privacy = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>Rankshift Chess · Privacy policy</title>
    ${icon}
    ${stylesheet}
  </head>
  <body class="privacy-page">
    <main>
      <a href="./">Back to Rankshift Chess</a>
      <h1>Privacy policy</h1>
      <div class="policy">${privacyContent(policy)}</div>
    </main>
  </body>
</html>
`
  checkPublicOutput(privacy)
  writeFileSync(join(root, 'index.html'), game)
  writeFileSync(join(root, 'privacy.html'), privacy)
}

if (import.meta.main) {
  copyFileSync('THIRD_PARTY.md', 'dist/THIRD_PARTY.md')
  copyFileSync('pages/_headers', 'dist/_headers')
  writeWebPages('dist', readFileSync('dist/index.html', 'utf8'))
}
