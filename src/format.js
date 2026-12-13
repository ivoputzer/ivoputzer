function formatScaled (abs, divisor) {
  const fixed = (abs / divisor).toFixed(1)
  return fixed.endsWith('.0') ? fixed.slice(0, -2) : fixed
}

export function formatCompact (n) {
  if (typeof n !== 'number' || !Number.isFinite(n)) {
    throw new TypeError(`Expected a finite number, received ${String(n)}`)
  }

  const sign = n < 0 ? '-' : ''
  const abs = Math.round(Math.abs(n))

  if (abs < 1_000) {
    return `${abs === 0 ? '' : sign}${abs}`
  }

  if (abs < 999_950) {
    return `${sign}${formatScaled(abs, 1_000)}k`
  }

  if (abs < 999_950_000) {
    return `${sign}${formatScaled(abs, 1_000_000)}M`
  }

  return `${sign}${formatScaled(abs, 1_000_000_000)}B`
}

export function formatBytes (bytes) {
  if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes < 0) {
    throw new TypeError(`Expected a non-negative finite byte count, received ${String(bytes)}`)
  }

  const rounded = Math.round(bytes)

  if (rounded < 1_000) {
    return `${rounded} B`
  }

  if (rounded < 999_950) {
    return `${formatScaled(rounded, 1_000)} kB`
  }

  if (rounded < 999_950_000) {
    return `${formatScaled(rounded, 1_000_000)} MB`
  }

  return `${formatScaled(rounded, 1_000_000_000)} GB`
}

export function formatRatio (count, total) {
  return `${formatCompact(count)}/${formatCompact(total)}`
}
