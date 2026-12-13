import { describe, it } from 'node:test'
import { deepEqual, equal, throws } from 'node:assert/strict'
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createBadgePayload, buildArtifacts, writeArtifacts, runBuild, isCliEntry } from '../src/build.js'

const SAMPLE_METRICS = {
  contributions: 1215,
  totalContributions: 14820,
  upstreamPrs: 42,
  stars: 1250,
  npmPackages: 14,
  activePackages: 12,
  npmDownloads: 48210,
  installSize: 142000,
  zeroDepPackages: 12,
  runtimeDeps: 0,
  transitiveDeps: 0,
  esmPackages: 10,
  npmProvenance: 5,
  stackoverflow: 3200,
  articles: 71,
  latestArticle: {
    title: 'Deterministic Boundaries',
    url: 'https://ivoputzer.github.io/blog/2026/deterministic-boundaries/',
    publishedAt: '2026-12-01'
  }
}

describe('buildArtifacts and writeArtifacts', () => {
  it('creates Shields.io Endpoint Schema v1 payloads with defaults and overrides', () => {
    const defPayload = createBadgePayload({
      label: 'stars',
      color: 'e3b341',
      namedLogo: 'github'
    }, '1.3k')

    deepEqual(defPayload, {
      schemaVersion: 1,
      label: 'stars',
      message: '1.3k',
      color: 'e3b341',
      labelColor: '24292f',
      style: 'flat-square',
      namedLogo: 'github'
    })

    const customPayload = createBadgePayload({
      label: 'custom',
      color: '000000',
      labelColor: '111111',
      style: 'flat',
      namedLogo: 'git'
    }, '10')

    equal(customPayload.labelColor, '111111')
    equal(customPayload.style, 'flat')
  })

  it('builds stats.json and all 14 Shields.io badge JSON files', () => {
    const fixedDate = new Date('2026-12-13T03:17:00.000Z')
    const files = buildArtifacts(SAMPLE_METRICS, { now: fixedDate })

    deepEqual(Object.keys(files).sort(), [
      'articles.json',
      'contributions.json',
      'esm-packages.json',
      'install-size.json',
      'npm-downloads.json',
      'npm-packages.json',
      'npm-provenance.json',
      'runtime-deps.json',
      'stackoverflow.json',
      'stars.json',
      'stats.json',
      'total-contributions.json',
      'transitive-deps.json',
      'upstream-prs.json',
      'zero-dep-packages.json'
    ])

    deepEqual(files['stats.json'], {
      updatedAt: '2026-12-13T03:17:00.000Z',
      raw: {
        contributions: 1215,
        totalContributions: 14820,
        upstreamPrs: 42,
        stars: 1250,
        npmPackages: 14,
        npmDownloads: 48210,
        installSize: 142000,
        zeroDepPackages: 12,
        runtimeDeps: 0,
        transitiveDeps: 0,
        esmPackages: 10,
        npmProvenance: 5,
        stackoverflow: 3200,
        articles: 71
      },
      formatted: {
        contributions: '1.2k',
        totalContributions: '14.8k',
        upstreamPrs: '42',
        stars: '1.3k',
        npmPackages: '14',
        npmDownloads: '48.2k',
        installSize: '142 kB',
        zeroDepPackages: '12/12',
        runtimeDeps: '0',
        transitiveDeps: '0',
        esmPackages: '10/12',
        npmProvenance: '5/12',
        stackoverflow: '3.2k',
        articles: '71'
      },
      latestArticle: SAMPLE_METRICS.latestArticle
    })

    equal(files['contributions.json'].label, 'contributions (1y)')
    equal(files['contributions.json'].message, '1.2k')

    equal(files['total-contributions.json'].label, 'contributions (total)')
    equal(files['total-contributions.json'].namedLogo, 'git')
    equal(files['total-contributions.json'].message, '14.8k')

    equal(files['install-size.json'].label, 'install size')
    equal(files['install-size.json'].message, '142 kB')

    equal(files['zero-dep-packages.json'].label, 'zero-dep pkgs')
    equal(files['zero-dep-packages.json'].message, '12/12')

    equal(files['transitive-deps.json'].label, 'transitive deps')
    equal(files['transitive-deps.json'].message, '0')

    equal(files['esm-packages.json'].label, 'esm packages')
    equal(files['esm-packages.json'].message, '10/12')

    equal(files['npm-provenance.json'].label, 'npm provenance')
    equal(files['npm-provenance.json'].message, '5/12')
  })

  it('falls back to npmPackages for ratio denominator, defaults latestArticle, and rejects invalid metrics', () => {
    const withoutOptionals = { ...SAMPLE_METRICS }
    delete withoutOptionals.latestArticle
    delete withoutOptionals.activePackages
    const files = buildArtifacts(withoutOptionals)
    equal(files['stats.json'].latestArticle, null)
    equal(files['zero-dep-packages.json'].message, '12/14')

    throws(
      () => buildArtifacts({ ...SAMPLE_METRICS, stars: -1 }),
      TypeError
    )
    throws(
      () => buildArtifacts({ ...SAMPLE_METRICS, stars: 1.5 }),
      TypeError
    )
  })

  it('writes all JSON artifacts to disk via runBuild and writeArtifacts', async () => {
    const tempDir = await mkdtemp(join(tmpdir(), 'ivoputzer-metrics-'))

    const fetchMock = async (url, init) => {
      if (url === 'https://api.github.com/graphql') {
        const body = JSON.parse(init.body)
        if (body.query.includes('UserMetrics')) {
          return new Response(JSON.stringify({
            data: {
              user: { contributionsCollection: { contributionCalendar: { totalContributions: 1420 } } },
              upstreamPrs: { issueCount: 15 }
            }
          }), { status: 200 })
        }
        return new Response(JSON.stringify({
          data: {
            repositoryOwner: {
              repositories: {
                pageInfo: { hasNextPage: false, endCursor: null },
                nodes: [{ isFork: false, isPrivate: false, stargazerCount: 50 }]
              }
            }
          }
        }), { status: 200 })
      }
      if (url.startsWith('https://registry.npmjs.org/-/v1/search')) {
        return new Response(JSON.stringify({ total: 0, objects: [] }), { status: 200 })
      }
      if (url.startsWith('https://api.stackexchange.com/2.3/users')) {
        return new Response(JSON.stringify({ items: [{ display_name: 'ivoputzer', reputation: 900 }] }), { status: 200 })
      }
      if (url === 'https://ivoputzer.github.io/llms.txt') {
        return new Response('- [Post A](https://ivoputzer.github.io/blog/2026/a/) (2026-12-01): Summary.', { status: 200 })
      }
      throw new Error(`Unexpected URL: ${url}`)
    }

    try {
      const fixedNow = new Date('2026-12-13T03:17:00.000Z')
      await runBuild({
        outDir: tempDir,
        fetchImpl: fetchMock,
        token: 'test-token',
        now: fixedNow
      })

      const writtenFiles = (await readdir(tempDir)).sort()
      equal(writtenFiles.length, 15)

      const parsedStats = JSON.parse(await readFile(join(tempDir, 'stats.json'), 'utf8'))
      equal(parsedStats.updatedAt, '2026-12-13T03:17:00.000Z')
      equal(parsedStats.raw.stars, 100)
      equal(parsedStats.formatted.totalContributions, '1.4k')

      await writeArtifacts({ 'custom.json': { ok: true } }, tempDir)
      const custom = JSON.parse(await readFile(join(tempDir, 'custom.json'), 'utf8'))
      deepEqual(custom, { ok: true })
    } finally {
      await rm(tempDir, { recursive: true, force: true })
    }
  })

  it('detects direct CLI entrypoint execution', () => {
    const thisFile = fileURLToPath(import.meta.url)
    equal(isCliEntry(thisFile, import.meta.url), true)
    equal(isCliEntry('', import.meta.url), false)
    equal(isCliEntry('/other/script.js', import.meta.url), false)
  })
})
