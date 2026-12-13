import { mkdir, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { config as defaultConfig } from './config.js'
import { collectMetrics } from './collect.js'
import {
  formatBytes,
  formatCompact,
  formatDuration,
  formatPercent,
  formatRatio,
  formatYears
} from './format.js'

export function createBadgePayload (badgeConfig, message, shieldsDefaults = defaultConfig.shields) {
  return {
    schemaVersion: shieldsDefaults.schemaVersion,
    label: badgeConfig.label,
    message,
    color: badgeConfig.color,
    labelColor: badgeConfig.labelColor ?? shieldsDefaults.labelColor,
    style: badgeConfig.style ?? shieldsDefaults.style,
    namedLogo: badgeConfig.namedLogo
  }
}

function validateMetricValue (key, value, format) {
  if (format === 'percent') {
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 100) {
      throw new TypeError(`Expected percentage between 0 and 100 for metric "${key}", received ${String(value)}`)
    }
    return
  }

  if (!Number.isInteger(value) || value < 0) {
    throw new TypeError(`Expected non-negative integer for metric "${key}", received ${String(value)}`)
  }
}

function formatMetricValue (value, format, activePackages) {
  if (format === 'bytes') {
    return formatBytes(value)
  }
  if (format === 'ratio') {
    return formatRatio(value, activePackages)
  }
  if (format === 'percent') {
    return formatPercent(value)
  }
  if (format === 'duration') {
    return formatDuration(value)
  }
  if (format === 'years') {
    return formatYears(value)
  }
  return formatCompact(value)
}

export function buildArtifacts (metrics, {
  config = defaultConfig,
  now = new Date()
} = {}) {
  const metricKeys = Object.keys(config.shields.badges)
  const activePackages = metrics.activePackages ?? metrics.npmPackages
  const raw = {}
  const formatted = {}

  for (const key of metricKeys) {
    const value = metrics[key]
    const badgeConfig = config.shields.badges[key]
    validateMetricValue(key, value, badgeConfig.format)
    raw[key] = value
    formatted[key] = formatMetricValue(value, badgeConfig.format, activePackages)
  }

  const latestArticle = metrics.latestArticle ?? null

  const stats = {
    updatedAt: now.toISOString(),
    raw,
    formatted,
    latestArticle
  }

  const files = {
    'stats.json': stats
  }

  for (const key of metricKeys) {
    const badgeConfig = config.shields.badges[key]
    files[badgeConfig.file] = createBadgePayload(badgeConfig, formatted[key], config.shields)
  }

  if (config.shields.latestArticle) {
    files[config.shields.latestArticle.file] = createBadgePayload(
      config.shields.latestArticle,
      latestArticle?.title ?? 'n/a',
      config.shields
    )
  }

  return files
}

export async function writeArtifacts (files, outDir = resolve('dist')) {
  await mkdir(outDir, { recursive: true })
  await Promise.all(
    Object.entries(files).map(([filename, payload]) =>
      writeFile(join(outDir, filename), `${JSON.stringify(payload, null, 2)}\n`, 'utf8')
    )
  )
}

export async function runBuild ({
  outDir = resolve('dist'),
  config = defaultConfig,
  fetchImpl = globalThis.fetch,
  token,
  now = new Date()
} = {}) {
  const metrics = await collectMetrics({ config, fetchImpl, token, now })
  const files = buildArtifacts(metrics, { config, now })
  await writeArtifacts(files, outDir)
  return files
}

export function isCliEntry (argv1 = process.argv[1], metaUrl = import.meta.url) {
  return Boolean(argv1) && resolve(argv1) === fileURLToPath(metaUrl)
}

/* node:coverage ignore next 3 */
if (isCliEntry()) {
  await runBuild()
}
