// The release builder inserts the content version and exact static file list.
// CacheStorage is shared by every application on the origin. Keep the original
// root cache name, and give nested installations their own namespace.
const scope = new URL(self.registration.scope)
const prefix =
  'rankshift-chess-' + (scope.pathname === '/' ? '' : encodeURIComponent(scope.pathname) + '-')
const version = prefix + '__VERSION__'
const absolute = (path) => new URL(path, scope).href
const home = absolute('./')
const pages = new Set([scope.pathname, new URL(absolute('index.html')).pathname])
const publicFile =
  /^\.\/(?:manifest\.webmanifest|THIRD_PARTY\.md|icons\/[\w-]+\.png|assets\/[\w-]+\.(?:js|css|svg|woff2|wav))?$/
const files = new Set(__FILES__.filter((file) => publicFile.test(file)).map(absolute))

let saving
function saveFiles() {
  if (!saving) {
    // addAll commits the batch only after every required dependency succeeds.
    const requests = [...files].map(
      (url) =>
        new Request(url, {
          cache: 'reload',
          mode: 'same-origin',
          redirect: 'error',
          credentials: 'omit',
          referrerPolicy: 'no-referrer',
        }),
    )
    saving = caches
      .open(version)
      .then((cache) => cache.addAll(requests))
      .finally(() => {
        saving = undefined
      })
  }
  return saving
}

self.addEventListener('install', (event) => {
  event.waitUntil(saveFiles())
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      // Cleanup failures should never prevent a complete replacement becoming usable.
      const old = (await caches.keys().catch(() => [])).filter(
        (name) =>
          name.startsWith(prefix) &&
          /^[a-f0-9]{16}$/.test(name.slice(prefix.length)) &&
          name !== version,
      )
      await Promise.allSettled(old.map((name) => caches.delete(name)))
      await self.clients.claim()
    })(),
  )
})

async function complete() {
  const cache = await caches.open(version)
  const keys = new Set((await cache.keys()).map((entry) => entry.url))
  return files.has(home) && [...files].every((url) => keys.has(url))
}

self.addEventListener('message', (event) => {
  if (event.data !== 'rankshift-offline-check' || !event.ports[0] || !event.source?.url) return
  const page = new URL(event.source.url)
  if (page.origin !== scope.origin || !pages.has(page.pathname)) return
  event.waitUntil(
    (async () => {
      try {
        // Browser eviction can leave the worker active but the cache empty.
        if (!(await complete())) await saveFiles()
        event.ports[0].postMessage(await complete())
      } catch {
        event.ports[0].postMessage(false)
      }
    })(),
  )
})

async function cached(input) {
  try {
    const cache = await caches.open(version)
    return await cache.match(input)
  } catch {
    return undefined
  }
}

async function navigate(request) {
  const controller = new AbortController()
  const network = fetch(request, { signal: controller.signal }).catch(() => null)
  let timer
  const timeout = new Promise((resolve) => {
    timer = setTimeout(() => resolve(null), 3500)
  })
  const response = await Promise.race([network, timeout])
  clearTimeout(timer)
  if (response && response.status < 500) return response
  const fallback = await cached(home)
  if (fallback) {
    controller.abort()
    return fallback
  }
  // Let a slow first load complete if there is no local copy to display.
  return (await network) || Response.error()
}

self.addEventListener('fetch', (event) => {
  const request = event.request
  const url = new URL(request.url)
  if (
    request.method !== 'GET' ||
    url.origin !== scope.origin ||
    request.headers.has('Authorization') ||
    url.username ||
    url.password
  )
    return
  if (request.mode === 'navigate') {
    if (pages.has(url.pathname)) event.respondWith(navigate(request))
    return
  }
  // Only exact public assets are eligible. Never cache arbitrary responses.
  if (!files.has(url.href)) return
  event.respondWith(cached(request).then((hit) => hit || fetch(request)))
})
