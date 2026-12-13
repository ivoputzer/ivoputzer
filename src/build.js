import { mkdir, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { config as defaultConfig } from './config.js'
import { collectMetrics } from './collect.js'
import { formatCompact } from './format.js'

const METRIC_KEYS = [
  'contributions',
  'upstreamPrs',
  'stars',
  'npmPackages',
  'npmDownloads',
  'runtimeDeps',
  'stackoverflow',
  'articles'
]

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

export function buildArtifacts (metrics, {
  config = defaultConfig,
  now = new Date()
} = {}) {
  const raw = {}
  const formatted = {}

  for (const key of METRIC_KEYS) {
    const value = metrics[key]
    if (!Number.isInteger(value) || value < 0) {
      throw new TypeError(`Expected non-negative integer for metric "${key}", received ${String(value)}`)
    }
    raw[key] = value
    formatted[key] = formatCompact(value)
  }

  const stats = {
    updatedAt: now.toISOString(),
    raw,
    formatted,
    latestArticle: metrics.latestArticle ?? null
  }

  const files = {
    'stats.json': stats
  }

  for (const key of METRIC_KEYS) {
    const badgeConfig = config.shields.badges[key]
    files[badgeConfig.file] = createBadgePayload(badgeConfig, formatted[key], config.shields)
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
  const metrics = await collectMetrics({ config, fetchImpl, token })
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
