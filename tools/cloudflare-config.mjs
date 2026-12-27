import { isDeepStrictEqual } from 'node:util'

const slug = /^[a-z0-9][a-z0-9-]{0,62}$/
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i

// Cloudflare can rename the app and provision a D1 ID when cloning the template.
// No other changes to the reviewed deployment privileges are needed.
export function checkConfig(config, mode = 'local') {
  const db = config.d1_databases?.[0]
  const id = db?.database_id
  const expected = {
    name: config.name,
    main: 'worker-dist/server/index.js',
    compatibility_date: '2025-04-01',
    workers_dev: true,
    preview_urls: false,
    observability: { enabled: false },
    d1_databases: [{
      binding: 'DB',
      database_name: db?.database_name,
      migrations_dir: 'drizzle',
      ...(id === undefined ? {} : { database_id: id }),
    }],
  }
  if (config.$schema === 'node_modules/wrangler/config-schema.json') expected.$schema = config.$schema
  if (typeof config.name !== 'string' || !slug.test(config.name) ||
      typeof db?.database_name !== 'string' || !slug.test(db.database_name) ||
      (id !== undefined && (typeof id !== 'string' || !uuid.test(id))) ||
      !isDeepStrictEqual(config, expected)) {
    throw Error('Unreviewed Cloudflare configuration. Check the Worker name, settings and DB binding.')
  }
  if (mode === 'public' && id !== undefined) throw Error('Remove the D1 identifier from the public template.')
  if (mode === 'deploy' && id === undefined) throw Error('Provision a dedicated D1 database before deployment. See CLOUDFLARE.md.')
  return config
}

export async function readConfig(path, mode) {
  const { default: wrangler } = await import('wrangler')
  const { rawConfig, redirected } = wrangler.experimental_readRawConfig({ config: path })
  if (redirected) throw Error('Unexpected Worker configuration redirect')
  return checkConfig(rawConfig, mode)
}

if (import.meta.main) {
  const path = process.argv[2]
  if (!['wrangler.jsonc', 'wrangler.owner.jsonc'].includes(path)) throw Error('Missing deployment configuration')
  await readConfig(path, 'deploy')
  console.log('Checked the deploy configuration and provisioned D1 binding.')
}
