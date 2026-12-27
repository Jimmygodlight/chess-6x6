import assert from 'node:assert/strict'
import test from 'node:test'
import { clockSettings, isClock, MAX_INCREMENT, MAX_MINUTES } from '../src/clock.ts'

test('untimed games and all whole-minute clocks use milliseconds on the server', () => {
  assert.equal(MAX_MINUTES, 60)
  assert.equal(MAX_INCREMENT, 30)
  assert.ok(isClock('none'))
  assert.deepEqual(clockSettings('none'), { start: 0, increment: 0 })
  for (let minutes = 1; minutes <= MAX_MINUTES; minutes++) {
    for (let seconds = 0; seconds <= MAX_INCREMENT; seconds++) {
      const code = `${minutes}+${seconds}`
      assert.ok(isClock(code))
      assert.deepEqual(clockSettings(code), { start: minutes * 60_000, increment: seconds * 1_000 })
    }
  }
})

test('clock codes reject invalid limits, noncanonical forms and coerced values', () => {
  for (const invalid of [
    '', 'None', 'none ', '0+0', '0+30', '61+0', '60+31', '1+100', '100+1',
    '7', '7+', '+2', '7++2', '7+-2', '-7+2', '07+2', '7+02', '7+00',
    '7.0+2', '7+2.5', '7e0+2', '0x7+2', '7 + 2', ' 7+2', '7+2 ', '7+2\n',
    '__proto__', 'constructor', 'toString', null, undefined, false, 7,
    ['7+2'], { start: 420_000, increment: 2_000 }, { toString: () => '7+2' },
  ]) assert.equal(isClock(invalid), false, String(invalid))
})
