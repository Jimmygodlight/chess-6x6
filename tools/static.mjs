import { copyFileSync, readFileSync, writeFileSync } from 'node:fs'
import { protectEntry } from './assets.mjs'
copyFileSync('THIRD_PARTY.md', 'dist/THIRD_PARTY.md')
copyFileSync('pages/_headers', 'dist/_headers')
writeFileSync('dist/index.html', protectEntry(readFileSync('dist/index.html', 'utf8'), 'dist'))
