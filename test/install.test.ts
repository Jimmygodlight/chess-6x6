import assert from 'node:assert/strict'
import { getEventListeners } from 'node:events'
import test, { type TestContext } from 'node:test'
import { setImmediate } from 'node:timers/promises'

let sequence = 0
async function setup(t: TestContext, standalone = false) {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const label = { textContent: '' }
  const button = {
    disabled: false,
    removed: false,
    remove() {
      this.removed = true
    },
  }
  let calls = 0
  const registration = Object.assign(new EventTarget(), {
    installing: null as EventTarget | null,
    waiting: null as EventTarget | null,
    active: {
      postMessage(data: string, ports: MessagePort[]) {
        assert.equal(data, 'rankshift-offline-check')
        ports[0].postMessage(true)
      },
    },
  })
  const service = {
    ready: Promise.resolve(registration),
    async register(path: string, options: RegistrationOptions) {
      calls++
      assert.equal(path, './sw.js')
      assert.equal(options.updateViaCache, 'none')
      return registration
    },
  }
  const tab = Object.assign(new EventTarget(), { isSecureContext: true })
  const globals = {
    navigator: { serviceWorker: service, standalone },
    window: tab,
    document: {
      querySelector: (selector: string) => (selector === '[data-offline-status]' ? label : button),
    },
    MessageChannel: class {
      port1 = { onmessage: (_event: { data: boolean }) => {}, close() {} }
      port2 = { postMessage: (data: boolean) => this.port1.onmessage({ data }) }
    },
  }
  for (const [name, value] of Object.entries(globals)) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, name)
    Object.defineProperty(globalThis, name, { configurable: true, value })
    t.after(() => {
      if (previous) Object.defineProperty(globalThis, name, previous)
      else Reflect.deleteProperty(globalThis, name)
    })
  }
  const api = (await import(
    '../src/install.ts?instance=' + ++sequence
  )) as typeof import('../src/install.ts')
  return { api, tab, service, label, button, registration, count: () => calls }
}

test('offline readiness depends on confirmed files and repeated setup is safe', async (t) => {
  const { api, label, count } = await setup(t)
  api.setupApp()
  api.setupApp()
  await setImmediate()
  assert.equal(count(), 1)
  assert.match(label.textContent, /Ready to play offline/)
  assert.match(api.appControls(), /Ready to play offline/)
})

test('a hung worker expires and a returning connection can recover', async (t) => {
  const { api, service, registration, tab, count } = await setup(t)
  service.ready = new Promise(() => {})
  api.setupApp()
  await setImmediate()
  t.mock.timers.tick(15000)
  await setImmediate()
  assert.match(api.appControls(), /Reload while online/)
  service.ready = Promise.resolve(registration)
  tab.dispatchEvent(new Event('online'))
  tab.dispatchEvent(new Event('online'))
  await setImmediate()
  assert.equal(count(), 2)
  assert.match(api.appControls(), /Ready to play offline/)
})

test('an older worker that cannot confirm its files never claims offline readiness', async (t) => {
  const { api, registration } = await setup(t)
  registration.active.postMessage = () => {}
  api.setupApp()
  await setImmediate()
  t.mock.timers.tick(3000)
  await setImmediate()
  assert.match(api.appControls(), /Reload while online/)
})

test('pending updates explain how to finish switching versions', async (t) => {
  const { api, registration } = await setup(t)
  registration.waiting = new EventTarget()
  api.setupApp()
  await setImmediate()
  assert.match(api.appControls(), /Close all game tabs/)
})

test('an update already installing at startup takes priority over a late cache reply', async (t) => {
  const { api, registration, label } = await setup(t)
  const worker = new EventTarget()
  registration.installing = worker
  let reply: MessagePort | undefined
  registration.active.postMessage = (_, ports) => {
    reply = ports[0]
  }
  api.setupApp()
  await setImmediate()
  assert.ok(reply)
  registration.installing = null
  registration.waiting = worker
  worker.dispatchEvent(new Event('statechange'))
  assert.match(label.textContent, /Close all game tabs/)
  reply.postMessage(true)
  await setImmediate()
  assert.match(label.textContent, /Close all game tabs/)
  assert.match(api.appControls(), /Close all game tabs/)
})

test('later updates refresh open settings and survive a cache timeout after retry', async (t) => {
  const { api, registration, label, tab } = await setup(t)
  registration.active.postMessage = (_, ports) => ports[0].postMessage(false)
  api.setupApp()
  await setImmediate()
  assert.match(label.textContent, /Reload while online/)
  registration.active.postMessage = () => {}
  tab.dispatchEvent(new Event('online'))
  await setImmediate()
  assert.equal(getEventListeners(registration, 'updatefound').length, 1)
  const worker = new EventTarget()
  registration.installing = worker
  registration.dispatchEvent(new Event('updatefound'))
  assert.doesNotMatch(label.textContent, /Close all game tabs/)
  registration.installing = null
  registration.waiting = worker
  worker.dispatchEvent(new Event('statechange'))
  assert.match(label.textContent, /Close all game tabs/)
  t.mock.timers.tick(3000)
  await setImmediate()
  assert.match(label.textContent, /Close all game tabs/)
  assert.match(api.appControls(), /Close all game tabs/)
})

test('blocked service worker access leaves the game usable and shows install guidance', async (t) => {
  const { api } = await setup(t)
  Object.defineProperty(navigator, 'serviceWorker', {
    get() {
      throw new Error('blocked')
    },
  })
  api.setupApp()
  await setImmediate()
  assert.match(api.appControls(), /Reload while online/)
  let help = 0
  await api.installApp(() => help++)
  assert.equal(help, 1)
})

test('double taps start one native prompt and appinstalled hides the control', async (t) => {
  const { api, tab, button } = await setup(t)
  api.setupApp()
  let calls = 0
  let help = 0
  const prompt = Object.assign(new Event('beforeinstallprompt', { cancelable: true }), {
    async prompt() {
      calls++
    },
    userChoice: Promise.resolve({ outcome: 'accepted' }),
  })
  tab.dispatchEvent(prompt)
  assert.equal(prompt.defaultPrevented, true)
  const first = api.installApp(() => help++)
  assert.ok(button.disabled)
  await api.installApp(() => help++)
  await first
  assert.equal(help, 0)
  assert.equal(calls, 1)
  assert.equal(button.disabled, false)
  assert.match(api.appControls(), /Install app/)
  tab.dispatchEvent(new Event('appinstalled'))
  assert.ok(button.removed)
  assert.doesNotMatch(api.appControls(), /Install app/)
})

test('dismissed or rejected prompts leave installation help accessible', async (t) => {
  const { api, tab, button } = await setup(t)
  api.setupApp()
  let calls = 0
  for (const fail of [false, true]) {
    tab.dispatchEvent(
      Object.assign(new Event('beforeinstallprompt'), {
        async prompt() {
          if (fail) throw new Error('Denied')
        },
        userChoice: Promise.resolve({ outcome: 'dismissed' }),
      }),
    )
    await api.installApp(() => calls++)
    assert.equal(button.disabled, false)
  }
  assert.equal(calls, 1)
  await api.installApp(() => calls++)
  assert.equal(calls, 2)
})

test('standalone iOS and insecure contexts show accurate availability', async (t) => {
  const { api, tab, count } = await setup(t, true)
  tab.isSecureContext = false
  api.setupApp()
  assert.equal(count(), 0)
  assert.match(api.appControls(), /unavailable/)
  assert.doesNotMatch(api.appControls(), /Install app/)
})

test('a browser prompt that never resolves releases the button after its deadline', async (t) => {
  const { api, tab, button } = await setup(t)
  api.setupApp()
  let help = 0
  tab.dispatchEvent(
    Object.assign(new Event('beforeinstallprompt'), {
      async prompt() {},
      userChoice: new Promise(() => {}),
    }),
  )
  const pending = api.installApp(() => help++)
  assert.equal(button.disabled, true)
  t.mock.timers.tick(60000)
  await pending
  assert.equal(button.disabled, false)
  assert.equal(help, 1)
})
