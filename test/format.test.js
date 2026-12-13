import { describe, it } from 'node:test'
import { equal, throws } from 'node:assert/strict'
import { formatCompact } from '../src/format.js'

describe('formatCompact', () => {
  it('formats exact integers below 1000', () => {
    equal(formatCompact(0), '0')
    equal(formatCompact(-0), '0')
    equal(formatCompact(1), '1')
    equal(formatCompact(42), '42')
    equal(formatCompact(999), '999')
    equal(formatCompact(12.6), '13')
    equal(formatCompact(-42), '-42')
  })

  it('formats thousands with lowercase k', () => {
    equal(formatCompact(1_000), '1k')
    equal(formatCompact(1_040), '1k')
    equal(formatCompact(1_420), '1.4k')
    equal(formatCompact(48_210), '48.2k')
    equal(formatCompact(999_949), '999.9k')
    equal(formatCompact(-1_420), '-1.4k')
  })

  it('formats millions and billions and handles boundary rollovers', () => {
    equal(formatCompact(999_950), '1M')
    equal(formatCompact(1_000_000), '1M')
    equal(formatCompact(1_200_000), '1.2M')
    equal(formatCompact(999_950_000), '1B')
    equal(formatCompact(2_450_000_000), '2.5B')
  })

  it('throws TypeError for non-finite values', () => {
    for (const invalid of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, '100', null, undefined]) {
      throws(() => formatCompact(invalid), TypeError)
    }
  })
})
