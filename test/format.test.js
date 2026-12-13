import { describe, it } from 'node:test'
import { equal, throws } from 'node:assert/strict'
import { formatBytes, formatCompact, formatRatio } from '../src/format.js'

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

describe('formatBytes and formatRatio', () => {
  it('formats byte counts across B, kB, MB, and GB', () => {
    equal(formatBytes(0), '0 B')
    equal(formatBytes(512), '512 B')
    equal(formatBytes(25_103), '25.1 kB')
    equal(formatBytes(142_000), '142 kB')
    equal(formatBytes(999_950), '1 MB')
    equal(formatBytes(1_250_000), '1.3 MB')
    equal(formatBytes(999_950_000), '1 GB')
    equal(formatBytes(2_450_000_000), '2.5 GB')
  })

  it('throws TypeError for negative or non-finite byte values', () => {
    for (const invalid of [-1, Number.NaN, Number.POSITIVE_INFINITY, '1024', null]) {
      throws(() => formatBytes(invalid), TypeError)
    }
  })

  it('formats compact numerator/denominator ratios', () => {
    equal(formatRatio(0, 0), '0/0')
    equal(formatRatio(12, 12), '12/12')
    equal(formatRatio(76, 80), '76/80')
    equal(formatRatio(1_200, 1_500), '1.2k/1.5k')
  })
})
