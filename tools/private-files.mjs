#!/usr/bin/env node
// A standalone, dependency-free gate. Install a reviewed copy, never a hook
// that runs project scripts from whatever branch happens to be checked out.
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const blocked = /(?:^|[\\/])(?:\.env(?:rc|\..*)?|\.dev\.vars(?:\..*)?|\.git-credentials|\.netrc|\.pypirc|id_(?:rsa|ed25519|ecdsa|dsa)|credentials(?:\.json)?|service[-_]account\.json|.*firebase-adminsdk.*\.json|wrangler\.owner\.jsonc|.*\.(?:key|pem|p12|pfx|kdbx|jks|ppk|tfstate(?:\.backup)?|sqlite3?(?:-\w+)?|db(?:-\w+)?|sql\.gz))$/is
const template = /(?:^|[\\/])(?:\.env|\.dev\.vars)\.(?:example|sample|template)$/i
export const privateFile = (path) =>
  /(?:^|[\\/])\.(?:wrangler|vercel|aws|ssh)(?:[\\/]|$)/i.test(path) ||
  (blocked.test(path) && !template.test(path))

function git(...args) {
  return execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
}

export function checkIndex() {
  // Use the complete index, including forced additions. Deletions are allowed.
  if (git('ls-files', '--cached', '--full-name', '-z').split('\0').some(privateFile))
    throw Error('Private file in Git index. Unstage it before committing.')
}

function install() {
  const hooks = git('rev-parse', '--git-path', 'hooks').trim()
  if (hooks !== '.git/hooks') throw Error('Existing or shared hook configuration. Install manually.')
  const file = join(hooks, 'pre-commit')
  if (existsSync(file)) throw Error('Refusing to replace a pre-commit hook.')
  writeFileSync(file, readFileSync(import.meta.filename), { flag: 'wx', mode: 0o755 })
  console.log('Installed the private filename check in this checkout.')
}

if (import.meta.main) {
  try {
    checkIndex()
    if (process.argv[2] === '--install') install()
  } catch {
    // Filenames, paths and Git errors can themselves contain sensitive data.
    console.error('Git privacy check stopped. Check the index for private files and verify the local hook setup.')
    process.exitCode = 1
  }
}
