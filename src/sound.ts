// Standalone embeds the cues. Hosted builds fetch each sample only when played.
import move from './audio/move.wav?url'
import jump from './audio/jump.wav?url'
import capture from './audio/capture.wav?url'
import check from './audio/check.wav?url'
import mate from './audio/mate.wav?url'

const samples = { move, jump, capture, check, mate }
export type Cue = keyof typeof samples
let context: AudioContext | undefined
const buffers = new Map<Cue, Promise<AudioBuffer | null>>()
const active = new Set<AudioBufferSourceNode>()
let generation = 0

// Mobile browsers require starting Web Audio inside a real interaction.
export function unlockSound() {
  if (typeof AudioContext === 'undefined') return
  try {
    if (!context) context = new AudioContext({ latencyHint: 'interactive' })
    const ctx = context
    if (ctx.state !== 'running') void ctx.resume().catch(() => {})
  } catch {
    /* Sound is optional in restricted browsers. */
  }
}

async function decodeCue(name: Cue, ctx: AudioContext) {
  const url = samples[name]
  if (url.startsWith('data:')) {
    const bytes = Uint8Array.from(atob(url.split(',')[1]!), (c) => c.charCodeAt(0))
    return ctx.decodeAudioData(bytes.buffer)
  }
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 3500)
  try {
    const response = await fetch(url, {
      mode: 'same-origin',
      credentials: 'omit',
      signal: controller.signal,
    })
    if (!response.ok) throw Error()
    return await ctx.decodeAudioData(await response.arrayBuffer())
  } finally {
    clearTimeout(timer)
  }
}

export function silence() {
  generation++
  for (const node of active) node.stop()
  active.clear()
}

export function playSound(name: Cue, delay = 0) {
  const ctx = context
  if (!ctx || document.hidden) return
  let buffer = buffers.get(name)
  if (!buffer) {
    buffer = decodeCue(name, ctx).catch(() => {
      buffers.delete(name)
      return null
    })
    buffers.set(name, buffer)
  }
  const when = ctx.currentTime + delay / 1000
  const id = generation
  void buffer
    .then((data) => {
      if (
        !data ||
        ctx.currentTime > when + 0.7 ||
        generation !== id ||
        ctx.state !== 'running' ||
        document.hidden
      )
        return
      const src = ctx.createBufferSource()
      src.buffer = data
      const gain = ctx.createGain()
      gain.gain.value = name === 'mate' ? 0.58 : 0.78
      src.connect(gain).connect(ctx.destination)
      src.onended = () => {
        active.delete(src)
        src.disconnect()
        gain.disconnect()
      }
      active.add(src)
      src.start(Math.max(ctx.currentTime, when))
    })
    .catch(() => {})
}
