import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createBadgePayload, buildArtifacts, writeArtifacts, runBuild, isCliEntry } from '../src/build.js'

const SAMPLE_METRICS = {
  contributions: 1420,
  upstreamPrs: 42,
  stars: 1250,
  npmPackages: 14,
  npmDownloads: 48210,
  runtimeDeps: 0,
  stackoverflow: 3200,
  articles: 28,
  latestArticle: {
    title: 'Deterministic Boundaries',
    url: 'https://ivoputzer.github.io/blog/2026/deterministic-boundaries/',
    publishedAt: '2026-12-01T00:00:00Z'
  }
}

describe('buildArtifacts and writeArtifacts', () => {
  it('creates Shields.io Endpoint Schema v1 payloads with defaults and overrides', () => {
    const defPayload = createBadgePayload({
      label: 'stars',
      color: 'e3b341',
      namedLogo: 'github'
    }, '1.3k')

    assert.deepEqual(defPayload, {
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

    assert.equal(customPayload.labelColor, '111111')
    assert.equal(customPayload.style, 'flat')
  })

  it('builds stats.json and all 8 Shields.io badge JSON files', () => {
    const fixedDate = new Date('2026-12-13T03:17:00.000Z')
    const files = buildArtifacts(SAMPLE_METRICS, { now: fixedDate })

    assert.deepEqual(Object.keys(files).sort(), [
      'articles.json',
      'contributions.json',
      'npm-downloads.json',
      'npm-packages.json',
      'runtime-deps.json',
      'stackoverflow.json',
      'stars.json',
      'stats.json',
      'upstream-prs.json'
    ])

    assert.deepEqual(files['stats.json'], {
      updatedAt: '2026-12-13T03:17:00.000Z',
      raw: {
        contributions: 1420,
        upstreamPrs: 42,
        stars: 1250,
        npmPackages: 14,
        npmDownloads: 48210,
        runtimeDeps: 0,
        stackoverflow: 3200,
        articles: 28
      },
      formatted: {
        contributions: '1.4k',
        upstreamPrs: '42',
        stars: '1.3k',
        npmPackages: '14',
        npmDownloads: '48.2k',
        runtimeDeps: '0',
        stackoverflow: '3.2k',
        articles: '28'
      },
      latestArticle: SAMPLE_METRICS.latestArticle
    })

    assert.equal(files['contributions.json'].label, 'contributions (1y)')
    assert.equal(files['contributions.json'].namedLogo, 'git')
    assert.equal(files['contributions.json'].message, '1.4k')

    assert.equal(files['upstream-prs.json'].label, 'upstream PRs')
    assert.equal(files['upstream-prs.json'].namedLogo, 'github')

    assert.equal(files['stars.json'].label, 'stars')
    assert.equal(files['stars.json'].namedLogo, 'github')

    assert.equal(files['npm-packages.json'].label, 'npm packages')
    assert.equal(files['npm-packages.json'].namedLogo, 'npm')

    assert.equal(files['npm-downloads.json'].label, 'downloads')
    assert.equal(files['npm-downloads.json'].namedLogo, 'npm')
    assert.equal(files['npm-downloads.json'].message, '48.2k')

    assert.equal(files['runtime-deps.json'].label, 'runtime deps')
    assert.equal(files['runtime-deps.json'].namedLogo, 'nodedotjs')
    assert.equal(files['runtime-deps.json'].message, '0')

    assert.equal(files['stackoverflow.json'].label, 'stackoverflow')
    assert.equal(files['stackoverflow.json'].namedLogo, 'stackoverflow')

    assert.equal(files['articles.json'].label, 'articles')
    assert.equal(files['articles.json'].namedLogo, 'rss')
  })

  it('defaults latestArticle to null and rejects invalid metric values', () => {
    const withoutLatest = { ...SAMPLE_METRICS }
    delete withoutLatest.latestArticle
    const files = buildArtifacts(withoutLatest)
    assert.equal(files['stats.json'].latestArticle, null)

    assert.throws(
      () => buildArtifacts({ ...SAMPLE_METRICS, stars: -1 }),
      TypeError
    )
    assert.throws(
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
      if (url === 'https://ivoputzer.github.io/feed.xml') {
        return new Response('<feed></feed>', { status: 200 })
      }
      if (url === 'https://ivoputzer.github.io/sitemap.xml') {
        return new Response('<urlset><url><loc>https://ivoputzer.github.io/blog/2026/a/</loc></url></urlset>', { status: 200 })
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
      assert.equal(writtenFiles.length, 9)

      const parsedStats = JSON.parse(await readFile(join(tempDir, 'stats.json'), 'utf8'))
      assert.equal(parsedStats.updatedAt, '2026-12-13T03:17:00.000Z')
      assert.equal(parsedStats.raw.stars, 100)
      assert.equal(parsedStats.formatted.contributions, '1.4k')

      await writeArtifacts({ 'custom.json': { ok: true } }, tempDir)
      const custom = JSON.parse(await readFile(join(tempDir, 'custom.json'), 'utf8'))
      assert.deepEqual(custom, { ok: true })
    } finally {
      await rm(tempDir, { recursive: true, force: true })
    }
  })

  it('detects direct CLI entrypoint execution', () => {
    const thisFile = fileURLToPath(import.meta.url)
    assert.equal(isCliEntry(thisFile, import.meta.url), true)
    assert.equal(isCliEntry('', import.meta.url), false)
    assert.equal(isCliEntry('/other/script.js', import.meta.url), false)
  })
})
