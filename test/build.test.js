import { describe, it } from 'node:test'
import { deepEqual, equal, throws } from 'node:assert/strict'
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { config } from '../src/config.js'
import { createBadgePayload, buildArtifacts, writeArtifacts, runBuild, isCliEntry } from '../src/build.js'

const SAMPLE_METRICS = {
  yearsShipping: 14,
  contributions: 1215,
  totalContributions: 14820,
  githubOrgs: 5,
  upstreamPrs: 42,
  upstreamRepos: 24,
  upstreamReviews: 64,
  stars: 1250,
  ciGreenRate: 99.4,
  medianCiSeconds: 34,
  npmOrgs: 2,
  npmPackages: 14,
  activePackages: 12,
  npmWeeklyDownloads: 2100,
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

  it('builds stats.json and all 23 Shields.io badge JSON files', () => {
    const fixedDate = new Date('2026-12-13T03:17:00.000Z')
    const files = buildArtifacts(SAMPLE_METRICS, { now: fixedDate })

    deepEqual(Object.keys(files).sort(), [
      'articles.json',
      'contributions.json',
      'esm-packages.json',
      'github-orgs.json',
      'install-size.json',
      'latest-article.json',
      'median-ci.json',
      'npm-downloads.json',
      'npm-orgs.json',
      'npm-packages.json',
      'npm-provenance.json',
      'npm-weekly-downloads.json',
      'pipeline-health.json',
      'runtime-deps.json',
      'stackoverflow.json',
      'stars.json',
      'stats.json',
      'total-contributions.json',
      'transitive-deps.json',
      'upstream-prs.json',
      'upstream-repos.json',
      'upstream-reviews.json',
      'years-shipping.json',
      'zero-dep-packages.json'
    ])

    deepEqual(files['stats.json'], {
      updatedAt: '2026-12-13T03:17:00.000Z',
      raw: {
        yearsShipping: 14,
        contributions: 1215,
        totalContributions: 14820,
        githubOrgs: 5,
        upstreamPrs: 42,
        upstreamRepos: 24,
        upstreamReviews: 64,
        stars: 1250,
        ciGreenRate: 99.4,
        medianCiSeconds: 34,
        npmOrgs: 2,
        npmPackages: 14,
        npmWeeklyDownloads: 2100,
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
        yearsShipping: '14+ yrs',
        contributions: '1.2k',
        totalContributions: '14.8k',
        githubOrgs: '5',
        upstreamPrs: '42',
        upstreamRepos: '24',
        upstreamReviews: '64',
        stars: '1.3k',
        ciGreenRate: '99.4%',
        medianCiSeconds: '34s',
        npmOrgs: '2',
        npmPackages: '14',
        npmWeeklyDownloads: '2.1k',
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

    equal(files['github-orgs.json'].label, 'github orgs')
    equal(files['github-orgs.json'].message, '5')

    equal(files['npm-orgs.json'].label, 'npm orgs')
    equal(files['npm-orgs.json'].message, '2')

    equal(files['npm-weekly-downloads.json'].label, 'weekly downloads')
    equal(files['npm-weekly-downloads.json'].message, '2.1k')

    equal(files['install-size.json'].label, 'total unpack size')
    equal(files['install-size.json'].message, '142 kB')
  })

  it('handles optional fields, custom config without latestArticle badge, and invalid metric values', () => {
    const withoutOptionals = { ...SAMPLE_METRICS }
    delete withoutOptionals.latestArticle
    delete withoutOptionals.activePackages
    const files = buildArtifacts(withoutOptionals)
    equal(files['stats.json'].latestArticle, null)
    equal(files['latest-article.json'].message, 'n/a')
    equal(files['zero-dep-packages.json'].message, '12/14')

    const noLatestBadgeConfig = {
      ...config,
      shields: {
        ...config.shields,
        latestArticle: null
      }
    }
    const withoutLatestFile = buildArtifacts(SAMPLE_METRICS, { config: noLatestBadgeConfig })
    equal(withoutLatestFile['latest-article.json'], undefined)

    throws(
      () => buildArtifacts({ ...SAMPLE_METRICS, stars: -1 }),
      TypeError
    )
    throws(
      () => buildArtifacts({ ...SAMPLE_METRICS, stars: 1.5 }),
      TypeError
    )
    throws(
      () => buildArtifacts({ ...SAMPLE_METRICS, ciGreenRate: 101 }),
      TypeError
    )
    throws(
      () => buildArtifacts({ ...SAMPLE_METRICS, ciGreenRate: -1 }),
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
              user: {
                createdAt: '2013-01-01T00:00:00Z',
                organizations: { totalCount: 5, nodes: [{ login: 'codin-gg' }] },
                contributionsCollection: { contributionCalendar: { totalContributions: 1420 } }
              },
              upstreamReviews: { issueCount: 10 }
            }
          }), { status: 200 })
        }
        if (body.query.includes('UpstreamPullRequests')) {
          return new Response(JSON.stringify({
            data: {
              search: {
                issueCount: 15,
                pageInfo: { hasNextPage: false, endCursor: null },
                nodes: [{ repository: { nameWithOwner: 'nodejs/node' } }]
              }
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
      if (url.startsWith('https://registry.npmjs.org/-/org/')) {
        return new Response(JSON.stringify({}), { status: 404 })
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
      equal(writtenFiles.length, 24)

      const parsedStats = JSON.parse(await readFile(join(tempDir, 'stats.json'), 'utf8'))
      equal(parsedStats.updatedAt, '2026-12-13T03:17:00.000Z')
      equal(parsedStats.raw.githubOrgs, 5)
      equal(parsedStats.formatted.yearsShipping, '14+ yrs')

      const latestBadge = JSON.parse(await readFile(join(tempDir, 'latest-article.json'), 'utf8'))
      equal(latestBadge.message, 'Post A')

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
