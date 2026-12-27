import { handleRoom, type Database } from './api.ts'
import { securityHeaders } from './headers.ts'

// The build supplies a closed list of public files, never the source tree.
declare const GAME_FILES: Record<string, [string, string]>

async function route(request: Request, db: Database): Promise<Response> {
  const url = new URL(request.url)
  const read = request.method === 'GET' || request.method === 'HEAD'
  if (url.protocol !== 'https:') {
    // Never replay a request carrying a seat secret across a redirect.
    if (!read || url.pathname.startsWith('/api/')) return new Response('HTTPS required', { status: 400 })
    url.protocol = 'https:'
    return new Response(null, { status: 308, headers: { Location: url.toString() } })
  }
  if (url.pathname === '/api/room') {
    if (url.search) return Response.json({ error: 'Unexpected query parameters.' }, { status: 400 })
    return handleRoom(request, db)
  }
  if (!read) return new Response('Method not allowed', { status: 405, headers: { Allow: 'GET, HEAD' } })
  const key = url.pathname === '/' ? '/index.html' : url.pathname
  if (!Object.hasOwn(GAME_FILES, key)) return new Response('Not found', { status: 404 })
  const [mime, encoded] = GAME_FILES[key]
  const bytes = request.method === 'HEAD' ? null : Uint8Array.from(atob(encoded), (c) => c.charCodeAt(0))
  return new Response(bytes, {
    headers: {
      'Content-Type': mime,
      'Cache-Control': key.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache',
    },
  })
}

export default {
  async fetch(request: Request, env: { DB: Database }): Promise<Response> {
    let response: Response
    try {
      response = await route(request, env.DB)
    } catch {
      response = Response.json({ error: 'Service unavailable.' }, { status: 503 })
    }
    for (const [name, value] of Object.entries(securityHeaders)) response.headers.set(name, value)
    if (!response.headers.has('Cache-Control')) response.headers.set('Cache-Control', 'no-store')
    return response
  },
}
