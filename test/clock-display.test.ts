import assert from 'node:assert/strict'
import test from 'node:test'
import { clockDescription, clockName, timeLeft, timePresets } from '../src/clock-display.ts'
import { isClock } from '../src/clock.ts'

test('host presets use valid server clocks and unambiguous labels', () => {
  assert.ok(timePresets.every(isClock))
  assert.deepEqual(timePresets.map(clockName), [
    'Untimed', '1 min', '3 min', '3 + 2', '5 min', '5 + 3', '10 min', '15 + 10',
  ])
  assert.equal(clockName('60+30'), '60 + 30')
  assert.equal(clockName('47+0'), '47 min')
})

test('invite preview and host explain the same control and when clocks start', () => {
  assert.equal(clockDescription('7+4'), '7 min each, plus 4 sec per move. Starts when your friend joins.')
  assert.equal(clockDescription('7+4', true), '7 min each, plus 4 sec per move. Starts when you join.')
  assert.equal(clockDescription('1+0', true), '1 min each. Starts when you join.')
  assert.match(clockDescription('none', true), /No time limit/)
  assert.doesNotMatch(clockDescription('none'), /Starts/)
})

test('clock rounds up, shows tenths near timeout and never goes negative', () => {
  for (const [ms, label] of [
    [3_600_000, '60:00'], [60_001, '1:01'], [59_999, '1:00'], [10_001, '0:11'],
    [10_000, '0:10'], [9_999, '0:10'], [9_900, '0:09.9'], [1_000, '0:01.0'],
    [101, '0:00.2'], [1, '0:00.1'], [0, '0:00'], [-10, '0:00'],
  ] as const) assert.equal(timeLeft(ms), label)
})
