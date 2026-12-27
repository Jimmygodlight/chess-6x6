import { clockSettings, type Clock } from './clock.ts'

export const timePresets = ['none', '1+0', '3+0', '3+2', '5+0', '5+3', '10+0', '15+10'] as const satisfies readonly Clock[]

export function clockName(clock: Clock) {
  if (clock === 'none') return 'Untimed'
  const { start, increment } = clockSettings(clock)
  return start / 60_000 + (increment ? ' + ' + increment / 1000 : ' min')
}

export function clockDescription(clock: Clock, guest = false) {
  if (clock === 'none') return guest
    ? 'No time limit. Return using the same browser.'
    : 'Play at your own pace. The invite expires after 7 days of inactivity.'
  const { start, increment } = clockSettings(clock)
  const base = start / 60_000 + ' min each'
  const bonus = increment ? ', plus ' + increment / 1000 + ' sec per move' : ''
  return base + bonus + (guest ? '. Starts when you join.' : '. Starts when your friend joins.')
}

// Round up so a player with time left never sees zero. Only show tenths
// during the last ten seconds.
export function timeLeft(ms: number) {
  if (ms <= 0) return '0:00'
  const tenths = Math.ceil(ms / 100)
  if (tenths < 100) return '0:0' + Math.floor(tenths / 10) + '.' + (tenths % 10)
  const seconds = Math.ceil(ms / 1000)
  return Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0')
}
