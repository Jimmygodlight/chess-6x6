import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { runInNewContext } from 'node:vm'

type WorkerEvent = {
  data?: string
  source?: { url: string }
  ports?: { postMessage: (data: boolean) => void }[]
  request?: { url: string; method: string; mode: string; headers: Headers }
  waitUntil?: (task: Promise<void>) => void
  respondWith?: (reply: Promise<Response>) => void
}

// Run the local worker template with an isolated cache and no network.
function worker(
  options: {
    scope?: string
    denyCache?: boolean
    denySave?: boolean
    fetch?: (request: unknown, init?: RequestInit) => Promise<Response>
    slow?: boolean
  } = {},
) {
  const scope = options.scope ?? 'https://game.test/'
  const listeners = new Map<string, (event: WorkerEvent) => void>()
  const installed: Request[] = []
  const deleted: string[] = []
  const shell = new Response('Offline game')
  const cache = {
    async keys() {
      return installed
    },
    async addAll(files: Request[]) {
      if (options.denySave) throw Error('Storage quota')
      installed.push(...files)
    },
    async match(input: string | Request) {
      return (typeof input === 'string' ? input : input.url) === scope ? shell : undefined
    },
  }
  const source = readFileSync(new URL('../tools/service-worker.js', import.meta.url), 'utf8')
  runInNewContext(source, {
    __FILES__: [
      './',
      './assets/app.js',
      './assets/capture-2Wzaj7.wav',
      './icons/mark.png',
      './manifest.webmanifest',
      './THIRD_PARTY.md',
      './privacy.html',
      './api/room',
      './assets/app.js?private',
      'https://other.test/file.css',
      '../other/',
    ],
    URL,
    Request,
    Response,
    AbortController,
    clearTimeout,
    setTimeout: (callback: () => void, delay: number) => setTimeout(callback, options.slow ? 0 : delay),
    self: {
      location: new URL('sw.js', scope),
      registration: { scope },
      clients: { claim() {} },
      addEventListener: listeners.set.bind(listeners),
    },
    caches: {
      open: async () => {
        if (options.denyCache) throw Error('No storage')
        return cache
      },
      keys: async () => [
        'rankshift-chess-0000000000000000',
        'rankshift-chess-other',
        'unrelated',
        'rankshift-chess-%2Fplay%2F-1234567890abcdef',
      ],
      delete: async (key: string) => deleted.push(key),
    },
    fetch:
      options.fetch ??
      (async () => {
        throw Error('Offline')
      }),
  })
  function dispatch(type: string) {
    let pending: Promise<void> | undefined
    listeners.get(type)!({
      waitUntil(task) {
        pending = task
      },
    })
    assert.ok(pending)
    return pending
  }
  function request(path: string, mode = 'navigate', method = 'GET', authorized = false) {
    let pending: Promise<Response> | undefined
    const headers = new Headers()
    if (authorized) headers.set('Authorization', 'test')
    listeners.get('fetch')!({
      request: { url: new URL(path, scope).href, mode, method, headers },
      respondWith(reply) {
        pending = reply
      },
    })
    return pending
  }
  function check(url = scope) {
    let pending: Promise<void> | undefined
    let answer: boolean | undefined
    listeners.get('message')!({
      data: 'rankshift-offline-check',
      source: { url },
      ports: [
        {
          postMessage(data) {
            answer = data
          },
        },
      ],
      waitUntil(task) {
        pending = task
      },
    })
    return pending?.then(() => answer)
  }
  return { installed, deleted, dispatch, request, shell, check }
}

test('offline installation includes only anonymous, same-origin public files', async () => {
  const { installed, deleted, dispatch } = worker()
  await dispatch('install')
  assert.deepEqual(
    installed.map((item) => new URL(item.url).pathname),
    [
      '/',
      '/assets/app.js',
      '/assets/capture-2Wzaj7.wav',
      '/icons/mark.png',
      '/manifest.webmanifest',
      '/THIRD_PARTY.md',
    ],
  )
  for (const file of installed) {
    assert.equal(file.credentials, 'omit')
    assert.equal(file.mode, 'same-origin')
    assert.equal(file.redirect, 'error')
    assert.equal(file.referrerPolicy, 'no-referrer')
  }
  await dispatch('activate')
  assert.deepEqual(deleted, ['rankshift-chess-0000000000000000'])
})

test('only game navigations get the offline document, never API or private requests', async () => {
  const { request, shell } = worker()
  assert.equal(await request('/?offline=true#2o.'), shell)
  assert.equal(await request('/index.html'), shell)
  assert.equal(request('/privacy.html'), undefined)
  assert.equal(request('/privacy.html', 'same-origin'), undefined)
  assert.equal(request('/api/room'), undefined)
  assert.equal(request('/api/room', 'same-origin', 'POST'), undefined)
  assert.equal(request('/assets/app.js?private', 'same-origin'), undefined)
  assert.equal(request('https://other.test/'), undefined)
  assert.equal(request('/', 'navigate', 'GET', true), undefined)
  assert.equal(request('/assets/app.js', 'same-origin', 'GET', true), undefined)
})

test('a scoped app updates only its own caches and handles only its own pages', async () => {
  const { dispatch, request, deleted, shell, check } = worker({ scope: 'https://game.test/play/' })
  await dispatch('activate')
  assert.deepEqual(deleted, ['rankshift-chess-%2Fplay%2F-1234567890abcdef'])
  assert.equal(await request('/play/index.html'), shell)
  assert.equal(request('/'), undefined)
  assert.equal(check('https://other.test/play/'), undefined)
  assert.equal(check('https://game.test/api/room'), undefined)
})

test('verify and repair an evicted release once even with concurrent tabs', async () => {
  const { dispatch, installed, check } = worker()
  await dispatch('install')
  assert.equal(await check(), true)
  assert.equal(installed.length, 6)
  installed.length = 0
  assert.deepEqual(await Promise.all([check(), check()]), [true, true])
  assert.equal(installed.length, 6)
  const denied = worker({ denySave: true })
  await assert.rejects(denied.dispatch('install'), /Storage quota/)
  assert.equal(await denied.check(), false)
  assert.equal(await worker({ denyCache: true }).check(), false)
})

test('when caches are blocked the network still serves assets and HTTP errors stay visible', async () => {
  const response = new Response('Asset')
  const network = worker({ denyCache: true, fetch: async () => response })
  assert.equal(await network.request('/assets/app.js', 'same-origin'), response)
  const missing = new Response('Missing', { status: 404 })
  assert.equal(await worker({ fetch: async () => missing }).request('/'), missing)
  const busy = new Response('Busy', { status: 503 })
  const app = worker({ fetch: async () => busy })
  assert.equal(await app.request('/'), app.shell)
  assert.equal(await worker({ denyCache: true, fetch: async () => busy }).request('/'), busy)
})

test('a stalled navigation uses the known game and cancels the late network request', async () => {
  let observed: AbortSignal | undefined
  const app = worker({
    slow: true,
    fetch: (_, options) =>
      new Promise((_, reject) => {
        observed = options?.signal ?? undefined
        observed?.addEventListener('abort', () => reject(Error('Cancelled')))
      }),
  })
  assert.equal(await app.request('/'), app.shell)
  assert.equal(observed?.aborted, true)
})
