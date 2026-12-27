// The Pages and multiplayer editions have a manifest. The local file stays independent.
type InstallEvent = Event & {
  prompt(): Promise<void>
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>
}

let pending: InstallEvent | undefined
let installed = false
let prompting = false
let started = false
let checking = false
const preparing = 'Preparing offline play…'
const unavailable = 'Offline play is unavailable in this browser.'
const failed = 'Couldn’t confirm offline play. Reload while online to try again.'
let cacheStatus = preparing
let registration: ServiceWorkerRegistration | undefined

function isApp() {
  return (
    installed ||
    window.matchMedia?.('(display-mode: standalone)').matches === true ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  )
}

// A replacement can finish installing before or after the active worker replies.
function offlineStatus() {
  return registration?.waiting
    ? 'Update ready. Close all game tabs and reopen while online to update offline play.'
    : cacheStatus
}

function updateStatus() {
  const label = document.querySelector<HTMLElement>('[data-offline-status]')
  if (label) label.textContent = offlineStatus()
  const button = document.querySelector<HTMLButtonElement>('[data-act="install"]')
  if (isApp()) button?.remove()
  else if (button) button.disabled = prompting
}

function watchInstalling() {
  registration?.installing?.addEventListener('statechange', updateStatus)
  updateStatus()
}

function bounded<T>(operation: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Timed out')), ms)
    operation.then(resolve, reject).finally(() => clearTimeout(timer))
  })
}

// An activated worker alone is insufficient. The browser can evict the game
// files separately, and a previous release may still control another tab.
async function checkCache(worker: ServiceWorker) {
  const channel = new MessageChannel()
  try {
    const answer = new Promise<boolean>((resolve) => {
      channel.port1.onmessage = ({ data }) => resolve(data === true)
      channel.port1.onmessageerror = () => resolve(false)
    })
    worker.postMessage('rankshift-offline-check', [channel.port2])
    return await bounded(answer, 3000)
  } finally {
    channel.port1.close()
  }
}

async function prepare() {
  if (checking) return
  checking = true
  try {
    const service = navigator.serviceWorker
    if (!service || !window.isSecureContext) {
      cacheStatus = unavailable
      return
    }
    const ready = await bounded(
      service.register('./sw.js', { updateViaCache: 'none' }).then(() => service.ready),
      15000,
    )
    if (registration !== ready) {
      registration?.removeEventListener('updatefound', watchInstalling)
      registration = ready
      registration.addEventListener('updatefound', watchInstalling)
    }
    watchInstalling()
    if (registration.waiting) return
    const active = registration.active
    cacheStatus = active && (await checkCache(active)) ? 'Ready to play offline' : failed
  } catch {
    cacheStatus = failed
  } finally {
    checking = false
    updateStatus()
  }
}

export function setupApp() {
  if (started) return
  started = true
  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault()
    pending = event as InstallEvent
    updateStatus()
  })
  window.addEventListener('appinstalled', () => {
    installed = true
    pending = undefined
    updateStatus()
  })
  window.addEventListener('online', () => {
    if (offlineStatus() === failed) void prepare()
  })
  void prepare()
}

export function appControls() {
  return `<div class="install-app">${isApp() ? '' : '<button class="import" data-act="install"' + (prompting ? ' disabled' : '') + '>Install app</button>'}
    <p class="desc" data-offline-status role="status">${offlineStatus()}</p></div>`
}

export async function installApp(showHelp: () => void) {
  if (prompting || isApp()) return
  const event = pending
  if (!event) {
    showHelp()
    return
  }
  pending = undefined
  prompting = true
  updateStatus()
  try {
    await bounded(
      Promise.resolve(event.prompt()).then(() => event.userChoice),
      60000,
    )
    // Only appinstalled confirms success. A prompt can be accepted and then
    // fail, in which case the user can still reopen installation instructions.
  } catch {
    if (!isApp() && document.querySelector('dialog[open] [data-act="install"]')) showHelp()
  } finally {
    prompting = false
    updateStatus()
  }
}
