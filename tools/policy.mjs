// Dependency-free preinstall gate. Errors intentionally omit untrusted values.
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { checkIndex } from './private-files.mjs'
import { securityHeaders } from '../server/headers.ts'

function ensure(ok, message) {
  if (!ok) throw Error(message)
}
export function checkLock(project, lock) {
  const root = lock.packages?.['']
  ensure(
    project.private && root && project.version === root.version && lock.lockfileVersion === 3,
    'Lockfile or version mismatch',
  )
  for (const group of ['dependencies', 'devDependencies']) {
    for (const [name, version] of Object.entries(project[group])) {
      ensure(
        /^\d+\.\d+\.\d+$/.test(version) &&
          root[group]?.[name] === version &&
          lock.packages['node_modules/' + name]?.version === version,
        'Unpinned or inconsistent direct dependency',
      )
    }
  }
  for (const [name, pkg] of Object.entries(lock.packages)) {
    if (!name) continue
    ensure(
      name.startsWith('node_modules/') &&
        !pkg.link &&
        /^https:\/\/registry\.npmjs\.org\/[\w@./-]+\.tgz$/.test(pkg.resolved) &&
        /^sha512-[A-Za-z0-9+/]{86}==$/.test(pkg.integrity),
      'Untrusted or unsigned lockfile entry',
    )
  }
}

export function checkCloud(config) {
  const allowed = ['name', 'main', 'compatibility_date', 'd1_databases', 'preview_urls', 'observability']
  ensure(
    Object.keys(config).every((k) => allowed.includes(k)) &&
      config.main === 'worker-dist/server/index.js' &&
      config.preview_urls === false &&
      config.observability?.enabled === false,
    'Unexpected Cloudflare configuration',
  )
  const [binding] = config.d1_databases
  ensure(
    config.d1_databases.length === 1 &&
      binding.binding === 'DB' &&
      binding.migrations_dir === 'drizzle' &&
      binding.database_id === 'REPLACE_WITH_YOUR_DATABASE_ID' &&
      !binding.remote,
    'Unexpected database configuration',
  )
}

// A preinstall guard for accidental additions. The CSP, disabled Vite env
// loading, release canary and decoded artifact scan are independent controls.
export function checkClientSource(src) {
  const code = src.replace(/\bimport\.meta\.env\.MODE\b/g, '')
  ensure(
    !/\b(?:eval|Function)\s*\(|\bprocess\s*(?:\.|\[)|\bimport\.meta\b|<script\b|\sstyle="/.test(code),
    'Review browser code under the CSP',
  )
  ensure(
    !/\b(?:sendBeacon|cookieStore)\b|\bdocument\s*\.\s*cookie\b/.test(code),
    'Review changes to browser data collection',
  )
}

export function checkSources() {
  const file = (name) => readFileSync(new URL('../' + name, import.meta.url), 'utf8')
  const json = (name) => JSON.parse(file(name))
  // Source ZIPs lack Git metadata. CI and development check the real index.
  if (existsSync('.git')) checkIndex()
  checkLock(json('package.json'), json('package-lock.json'))
  const config = file('.npmrc').trim().split(/\r?\n/).sort()
  ensure(
    config.join('|') ===
      [
        'save-exact=true',
        'ignore-scripts=true',
        'registry=https://registry.npmjs.org/',
        'strict-ssl=true',
      ]
        .sort()
        .join('|'),
    'Unexpected npm configuration',
  )
  checkCloud(json('wrangler.example.jsonc'))
  const pagesHeaders = file('pages/_headers').split(/\r?\n/)
  for (const [key, value] of Object.entries(securityHeaders)) {
    ensure(pagesHeaders.includes('  ' + key + ': ' + value), 'Pages policy differs from Worker')
  }
  for (const name of readdirSync(new URL('../src/', import.meta.url), { recursive: true })) {
    if (/\.[cm]?[jt]sx?$/.test(name)) checkClientSource(file('src/' + name))
  }
  checkClientSource(file('tools/service-worker.js'))
  checkClientSource(file('ios/Rankshift/NativeBridge.js'))
  ensure(
    !/\son[a-z]+=|\sstyle=|<script\b[^>]*\bsrc=["']https?:/i.test(file('index.html')),
    'Unexpected document source',
  )
  const journal = json('drizzle/meta/_journal.json')
  const sql = readdirSync(new URL('../drizzle/', import.meta.url))
    .filter((f) => f.endsWith('.sql'))
    .sort()
  ensure(
    journal.entries.length === sql.length &&
      sql.every(
        (f, i) =>
          journal.entries[i].tag + '.sql' === f &&
          journal.entries[i].idx === i &&
          !/\b(?:DROP|DELETE|UPDATE|INSERT|ATTACH|PRAGMA)\b/i.test(file('drizzle/' + f)),
      ),
    'Review schema or migration history before release',
  )
}

if (import.meta.main) {
  checkSources()
  console.log(
    'Package integrity policy, browser sources, headers, Cloudflare template and migration journal checked.',
  )
}
