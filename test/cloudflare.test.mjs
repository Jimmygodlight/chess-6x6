import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { checkConfig } from '../tools/cloudflare-config.mjs'

const base = JSON.parse(readFileSync('wrangler.example.jsonc'))
base.workers_dev = true
delete base.d1_databases[0].database_id

test('Cloudflare public template and provisioned owner configuration stay separate', () => {
  checkConfig(base, 'public')
  assert.throws(() => checkConfig(base, 'deploy'))
  const owner = structuredClone(base)
  owner.name = 'my-rankshift'
  owner.d1_databases[0].database_name = 'my-rankshift-matches'
  owner.d1_databases[0].database_id = randomUUID()
  checkConfig(owner, 'deploy')
  assert.throws(() => checkConfig(owner, 'public'))
})

test('deploy guard rejects unexpected bindings, logging, scripts and migration paths', () => {
  for (const extra of [
    { vars: { debug: true } }, { preview_urls: true }, { observability: { enabled: true } },
    { main: 'other.js' }, { routes: [] }, { name: '../bad' }, { workers_dev: false },
    { d1_databases: [] }, { d1_databases: [...base.d1_databases, ...base.d1_databases] },
  ]) assert.throws(() => checkConfig({ ...base, ...extra }))
  for (const change of [
    { migrations_dir: '../drizzle' }, { remote: true }, { database_id: 'placeholder' }, { binding: 'OTHER' },
  ]) assert.throws(() => checkConfig({ ...base, d1_databases: [{ ...base.d1_databases[0], ...change }] }))
})
