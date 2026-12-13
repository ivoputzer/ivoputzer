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

export function formatPercent (rate) {
  if (typeof rate !== 'number' || !Number.isFinite(rate) || rate < 0 || rate > 100) {
    throw new TypeError(`Expected a percentage between 0 and 100, received ${String(rate)}`)
  }

  const fixed = rate.toFixed(1)
  return `${fixed.endsWith('.0') ? fixed.slice(0, -2) : fixed}%`
}

export function formatDuration (seconds) {
  if (typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds < 0) {
    throw new TypeError(`Expected non-negative finite seconds, received ${String(seconds)}`)
  }

  const total = Math.round(seconds)

  if (total < 60) {
    return `${total}s`
  }

  if (total < 3_600) {
    const mins = Math.floor(total / 60)
    const secs = total % 60
    return secs === 0 ? `${mins}m` : `${mins}m ${secs}s`
  }

  const hours = Math.floor(total / 3_600)
  const mins = Math.floor((total % 3_600) / 60)
  return mins === 0 ? `${hours}h` : `${hours}h ${mins}m`
}

export function formatYears (years) {
  if (typeof years !== 'number' || !Number.isFinite(years) || years < 0) {
    throw new TypeError(`Expected non-negative finite years, received ${String(years)}`)
  }

  const rounded = Math.round(years)
  if (rounded === 0) {
    return '0 yrs'
  }
  if (rounded === 1) {
    return '1 yr'
  }
  return `${rounded}+ yrs`
}
