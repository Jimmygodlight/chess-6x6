export const MAX_MINUTES = 60
export const MAX_INCREMENT = 30
export type Clock = 'none' | `${number}+${number}`

// Use the original minutes+seconds wire format for presets and custom clocks.
function parseClock(value: unknown) {
  if (value === 'none') return { start: 0, increment: 0 }
  if (typeof value !== 'string') return null
  const parts = /^([1-9]\d?)\+(0|[1-9]\d?)$/.exec(value)
  if (!parts) return null
  const minutes = Number(parts[1])
  const seconds = Number(parts[2])
  if (minutes > MAX_MINUTES || seconds > MAX_INCREMENT) return null
  return { start: minutes * 60_000, increment: seconds * 1_000 }
}

export function isClock(value: unknown): value is Clock {
  return parseClock(value) !== null
}

export function clockSettings(clock: Clock) {
  const settings = parseClock(clock)
  if (!settings) throw new RangeError('Invalid clock')
  return settings
}
