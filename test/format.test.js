import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { formatCompact } from '../src/format.js'

describe('formatCompact', () => {
  it('formats exact integers below 1000', () => {
    assert.equal(formatCompact(0), '0')
    assert.equal(formatCompact(-0), '0')
    assert.equal(formatCompact(1), '1')
    assert.equal(formatCompact(42), '42')
    assert.equal(formatCompact(999), '999')
    assert.equal(formatCompact(12.6), '13')
    assert.equal(formatCompact(-42), '-42')
  })

  it('formats thousands with lowercase k', () => {
    assert.equal(formatCompact(1_000), '1k')
    assert.equal(formatCompact(1_040), '1k')
    assert.equal(formatCompact(1_420), '1.4k')
    assert.equal(formatCompact(48_210), '48.2k')
    assert.equal(formatCompact(999_949), '999.9k')
    assert.equal(formatCompact(-1_420), '-1.4k')
  })

  it('formats millions and billions and handles boundary rollovers', () => {
    assert.equal(formatCompact(999_950), '1M')
    assert.equal(formatCompact(1_000_000), '1M')
    assert.equal(formatCompact(1_200_000), '1.2M')
    assert.equal(formatCompact(999_950_000), '1B')
    assert.equal(formatCompact(2_450_000_000), '2.5B')
  })

  it('throws TypeError for non-finite values', () => {
    for (const invalid of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, '100', null, undefined]) {
      assert.throws(() => formatCompact(invalid), TypeError)
    }
  })
})
