// node server/local.ts [pages-dist|dist] — local development and integration tests only.
import { existsSync, readFileSync } from 'node:fs'
import { readFile, realpath } from 'node:fs/promises'
import { createServer, type IncomingMessage } from 'node:http'
import { extname, resolve, sep } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { Readable } from 'node:stream'
import { handleRoom, type Database } from './api.ts'
import { securityHeaders } from './headers.ts'

export function localDatabase(db: DatabaseSync): Database {
  db.exec(readFileSync(new URL('../drizzle/0000_matches.sql', import.meta.url), 'utf8'))
  db.exec(readFileSync(new URL('../drizzle/0001_room_limits.sql', import.meta.url), 'utf8'))
  return {
    prepare(sql) {
      const query = db.prepare(sql)
      return {
        bind(...values) {
          return {
            async first<T>() {
              return (query.get(...values) as T | undefined) ?? null
            },
            async run() {
              const { changes } = query.run(...values)
              return { meta: { changes: Number(changes) } }
            },
          }
        },
      }
    },
  }
}

const mime: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.woff2': 'font/woff2',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webmanifest': 'application/manifest+json',
  '.md': 'text/plain; charset=utf-8',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
}

const roomHeaders = new Set([
  'origin',
  'sec-fetch-site',
  'content-type',
  'content-length',
  'content-encoding',
])
function roomRequest(url: URL, req: IncomingMessage) {
  const headers = new Headers()
  for (let i = 0; i < req.rawHeaders.length; i += 2) {
    const name = req.rawHeaders[i].toLowerCase()
    if (roomHeaders.has(name)) headers.append(name, req.rawHeaders[i + 1])
  }
  const init = {
    method: req.method,
    headers,
    body: req.method === 'POST' ? (Readable.toWeb(req) as ReadableStream<Uint8Array>) : undefined,
    duplex: 'half',
  }
  return new Request(url, init)
}

if (import.meta.main) {
  const port = Number(process.env.PORT ?? 4174)
  const dir =
    process.argv[2] ?? process.env.ASSETS_DIR ?? (existsSync('pages-dist') ? 'pages-dist' : 'dist')
  const root = await realpath(dir)
  const sqlite = new DatabaseSync(process.env.SQLITE_PATH ?? ':memory:')
  const db = localDatabase(sqlite)

  const server = createServer(async (req, res) => {
    for (const [name, value] of Object.entries(securityHeaders)) {
      if (name.toLowerCase() !== 'strict-transport-security') res.setHeader(name, value)
    }
    res.setHeader('Cache-Control', 'no-store')
    const host = req.headers.host
    if (host !== `127.0.0.1:${port}` && host !== `localhost:${port}`) {
      res.writeHead(403).end()
      return
    }
    try {
      if (!req.url?.startsWith('/')) {
        res.writeHead(400).end()
        return
      }
      const url = new URL('http://' + host + req.url)
      if (url.pathname === '/api/room') {
        const reply = await handleRoom(roomRequest(url, req), db)
        res.writeHead(reply.status, Object.fromEntries(reply.headers)).end(await reply.text())
        return
      }
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        res.writeHead(405, { Allow: 'GET, HEAD' }).end()
        return
      }
      const path = url.pathname === '/' ? '/index.html' : decodeURIComponent(url.pathname)
      const file = await realpath(resolve(root, '.' + path))
      const type = mime[extname(file)]
      if (!file.startsWith(root + sep) || !type) {
        res.writeHead(404).end()
        return
      }
      const content = await readFile(file)
      res
        .writeHead(200, {
          'Content-Type': type,
          'Cache-Control': 'no-cache',
        })
        .end(req.method === 'HEAD' ? undefined : content)
    } catch {
      res.writeHead(404).end()
    }
  })
  server.on('close', () => sqlite.close())
  server.listen(port, '127.0.0.1', () => console.log(`Serving ${dir} on http://127.0.0.1:${port}`))
}
