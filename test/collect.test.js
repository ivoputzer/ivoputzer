import { describe, it, beforeEach, afterEach } from 'node:test'
import { deepEqual, equal, ok, rejects } from 'node:assert/strict'
import { config } from '../src/config.js'
import {
  mapPool,
  encodePackageName,
  extractPackageScope,
  resolveDependencyName,
  computeMedian,
  parseBlogMetrics,
  collectGitHubMetrics,
  collectNpmMetrics,
  collectStackOverflowMetrics,
  collectBlogMetrics,
  collectMetrics
} from '../src/collect.js'

function jsonResponse (body, status = 200, statusText = 'OK', extraHeaders = {}) {
  return new Response(JSON.stringify(body), {
    status,
    statusText,
    headers: { 'Content-Type': 'application/json', ...extraHeaders }
  })
}

function textResponse (body, status = 200, statusText = 'OK') {
  return new Response(body, {
    status,
    statusText,
    headers: { 'Content-Type': 'text/plain' }
  })
}

describe('collect helpers', () => {
  it('encodes package names, extracts scopes, resolves npm: aliases, computes medians, and bounds concurrency', async () => {
    equal(encodePackageName('@codin-gg/ctx'), '@codin-gg%2Fctx')
    equal(encodePackageName('plain-pkg'), 'plain-pkg')
    equal(extractPackageScope('@codin-gg/ctx'), 'codin-gg')
    equal(extractPackageScope('@/invalid'), null)
    equal(extractPackageScope('plain-pkg'), null)
    equal(resolveDependencyName('ws', '^8.18.0'), 'ws')
    equal(resolveDependencyName('wrap-ansi-cjs', 'npm:wrap-ansi@^7.0.0'), 'wrap-ansi')
    equal(resolveDependencyName('ctx-alias', 'npm:@codin-gg/ctx@^0.2.0'), '@codin-gg/ctx')
    equal(resolveDependencyName('bare-alias', 'npm:bare-pkg'), 'bare-pkg')

    equal(computeMedian([]), 0)
    equal(computeMedian([45, 15, 30]), 30)
    equal(computeMedian([10, 21, 30, 41]), 26)

    let active = 0
    let maxActive = 0
    const mapped = await mapPool([1, 2, 3, 4, 5], 2, async (n) => {
      active += 1
      maxActive = Math.max(maxActive, active)
      await Promise.resolve()
      active -= 1
      return n * 10
    })
    deepEqual(mapped, [10, 20, 30, 40, 50])
    ok(maxActive <= 2)
  })

  it('parses article count and latest article from llms.txt markdown', () => {
    const llmsTxt = [
      '# @ivoputzer (Ivo von Putzer)',
      '',
      '## Pages',
      '- [Whoami](https://ivoputzer.github.io/whoami/): Bio.',
      '',
      '## Blog',
      '- [I Lost My Domain, Reclaimed My Archive, and Moved Back to GitHub Pages](https://ivoputzer.github.io/blog/2026/i-lost-my-domain-reclaimed-my-archive-and-moved-back-to-gh-pages/) (2026-12-01): Summary.',
      '- [TIL: Using [Symbol.dispose] in Node](https://ivoputzer.github.io/blog/2026/symbol-dispose/): No date suffix.',
      '',
      '## Work',
      '- [yieldx](https://ivoputzer.github.io/work/yieldx/) (Open Source): Runner.'
    ].join('\n')

    deepEqual(parseBlogMetrics(llmsTxt), {
      articles: 2,
      latestArticle: {
        title: 'I Lost My Domain, Reclaimed My Archive, and Moved Back to GitHub Pages',
        url: 'https://ivoputzer.github.io/blog/2026/i-lost-my-domain-reclaimed-my-archive-and-moved-back-to-gh-pages/',
        publishedAt: '2026-12-01'
      }
    })

    const withoutDate = '- [Plain Entry](https://ivoputzer.github.io/blog/2025/plain/)'
    deepEqual(parseBlogMetrics(withoutDate), {
      articles: 1,
      latestArticle: {
        title: 'Plain Entry',
        url: 'https://ivoputzer.github.io/blog/2025/plain/',
        publishedAt: null
      }
    })

    deepEqual(parseBlogMetrics('# Empty'), {
      articles: 0,
      latestArticle: null
    })
  })
})

describe('collectGitHubMetrics', () => {
  const savedGhStatsToken = process.env.GH_STATS_TOKEN
  const savedGithubToken = process.env.GITHUB_TOKEN

  beforeEach(() => {
    delete process.env.GH_STATS_TOKEN
    delete process.env.GITHUB_TOKEN
  })

  afterEach(() => {
    if (savedGhStatsToken !== undefined) process.env.GH_STATS_TOKEN = savedGhStatsToken
    else delete process.env.GH_STATS_TOKEN
    if (savedGithubToken !== undefined) process.env.GITHUB_TOKEN = savedGithubToken
    else delete process.env.GITHUB_TOKEN
  })

  it('throws when no GitHub token is provided', async () => {
    await rejects(
      () => collectGitHubMetrics(config, { fetchImpl: async () => jsonResponse({}) }),
      /Missing GitHub token/
    )
  })

  it('queries contributions, orgs, tenure, upstream PRs/repos/reviews, paginated stars, and 30d CI health', async () => {
    process.env.GITHUB_TOKEN = 'env-token'
    const fixedNow = new Date('2026-12-13T03:17:00.000Z')
    const calls = []

    const fetchMock = async (url, init) => {
      calls.push({ url, init })

      if (url === 'https://api.github.com/graphql') {
        const body = JSON.parse(init.body)

        if (body.query.includes('UserMetrics')) {
          equal(body.variables.login, 'ivoputzer')
          equal(
            body.variables.reviewQuery,
            'is:pr reviewed-by:ivoputzer -user:ivoputzer -org:codin-gg'
          )
          return jsonResponse({
            data: {
              user: {
                createdAt: '2013-04-10T00:00:00Z',
                organizations: {
                  totalCount: 5,
                  nodes: [
                    { login: 'devlogs' },
                    { login: 'codin-gg' },
                    {}
                  ]
                },
                contributionsCollection: {
                  contributionYears: [2026, 2025, 2024],
                  contributionCalendar: { totalContributions: 1215 }
                }
              },
              upstreamReviews: { issueCount: 64 }
            }
          })
        }

        if (body.query.includes('YearlyContributions')) {
          return jsonResponse({
            data: {
              user: {
                y2026: { contributionCalendar: { totalContributions: 1215 } },
                y2025: { contributionCalendar: { totalContributions: 1605 } },
                y2024: {}
              }
            }
          })
        }

        if (body.query.includes('UpstreamPullRequests')) {
          equal(
            body.variables.prQuery,
            'author:ivoputzer is:pr is:merged -user:ivoputzer -org:codin-gg'
          )
          if (body.variables.cursor === null) {
            return jsonResponse({
              data: {
                search: {
                  issueCount: 37,
                  pageInfo: { hasNextPage: true, endCursor: 'pr-cursor-1' },
                  nodes: [
                    { repository: { nameWithOwner: 'nodejs/node' } },
                    { repository: { nameWithOwner: 'artilleryio/artillery' } },
                    {}
                  ]
                }
              }
            })
          }
          return jsonResponse({
            data: {
              search: {
                issueCount: 37,
                pageInfo: { hasNextPage: false, endCursor: null },
                nodes: [
                  { repository: { nameWithOwner: 'nodejs/node' } },
                  { repository: { nameWithOwner: 'fastify/fastify' } }
                ]
              }
            }
          })
        }

        if (body.variables.login === 'ivoputzer' && body.variables.cursor === null) {
          return jsonResponse({
            data: {
              repositoryOwner: {
                repositories: {
                  pageInfo: { hasNextPage: true, endCursor: 'cursor-1' },
                  nodes: [
                    {
                      nameWithOwner: 'ivoputzer/wss',
                      isFork: false,
                      isPrivate: false,
                      isArchived: false,
                      stargazerCount: 100,
                      defaultBranchRef: { name: 'main' }
                    },
                    { isFork: true, isPrivate: false, stargazerCount: 999 },
                    { isFork: false, isPrivate: true, stargazerCount: 888 }
                  ]
                }
              }
            }
          })
        }

        if (body.variables.login === 'ivoputzer' && body.variables.cursor === 'cursor-1') {
          return jsonResponse({
            data: {
              repositoryOwner: {
                repositories: {
                  pageInfo: { hasNextPage: false, endCursor: null },
                  nodes: [
                    {
                      nameWithOwner: 'ivoputzer/archived-repo',
                      isFork: false,
                      isPrivate: false,
                      isArchived: true,
                      stargazerCount: 50,
                      defaultBranchRef: { name: 'main' }
                    }
                  ]
                }
              }
            }
          })
        }

        if (body.variables.login === 'codin-gg') {
          return jsonResponse({
            data: {
              repositoryOwner: {
                repositories: {
                  pageInfo: {},
                  nodes: [
                    {
                      nameWithOwner: 'codin-gg/ctx',
                      isFork: false,
                      isPrivate: false,
                      isArchived: false,
                      stargazerCount: 75,
                      defaultBranchRef: { name: 'main' }
                    },
                    {
                      nameWithOwner: 'codin-gg/disabled-actions',
                      isFork: false,
                      isPrivate: false,
                      isArchived: false,
                      stargazerCount: 0,
                      defaultBranchRef: { name: 'main' }
                    }
                  ]
                }
              }
            }
          })
        }
      }

      if (url === 'https://api.github.com/repos/ivoputzer/wss/actions/runs?branch=main&status=completed&created=%3E%3D2026-11-13&per_page=100') {
        return jsonResponse({
          workflow_runs: [
            {
              conclusion: 'success',
              run_started_at: '2026-12-10T10:00:00Z',
              updated_at: '2026-12-10T10:00:30Z'
            },
            {
              conclusion: 'success',
              created_at: '2026-12-11T10:00:00Z',
              updated_at: '2026-12-11T10:00:34Z'
            },
            {
              conclusion: 'cancelled',
              run_started_at: '2026-12-11T11:00:00Z',
              updated_at: '2026-12-11T11:05:00Z'
            },
            {
              run_started_at: '2026-12-11T12:00:00Z',
              updated_at: '2026-12-11T12:05:00Z'
            }
          ]
        })
      }

      if (url === 'https://api.github.com/repos/codin-gg/ctx/actions/runs?branch=main&status=completed&created=%3E%3D2026-11-13&per_page=100') {
        return jsonResponse({
          workflow_runs: [
            {
              conclusion: 'failure',
              run_started_at: '2026-12-12T10:00:00Z',
              updated_at: '2026-12-12T10:01:00Z'
            },
            {
              conclusion: 'success',
              run_started_at: 'invalid-date',
              updated_at: '2026-12-12T10:01:00Z'
            }
          ]
        })
      }

      if (url === 'https://api.github.com/repos/codin-gg/disabled-actions/actions/runs?branch=main&status=completed&created=%3E%3D2026-11-13&per_page=100') {
        return jsonResponse({ message: 'Forbidden' }, 403, 'Forbidden')
      }

      throw new Error(`Unexpected GitHub call: ${url}`)
    }

    const result = await collectGitHubMetrics(config, { fetchImpl: fetchMock, now: fixedNow })
    deepEqual(result, {
      yearsShipping: 14,
      githubOrgs: 5,
      contributions: 1215,
      totalContributions: 2820,
      upstreamPrs: 37,
      upstreamRepos: 3,
      upstreamReviews: 64,
      stars: 225,
      ciGreenRate: 75,
      medianCiSeconds: 34
    })
    equal(calls[0].init.headers.Authorization, 'Bearer env-token')
    equal(calls[0].init.headers['User-Agent'], config.userAgent)
    ok(calls[0].init.signal instanceof AbortSignal)
  })

  it('handles empty CI runs, missing careerStartYear/ciWindowDays, and GraphQL/HTTP errors', async () => {
    const minimalConfig = {
      ...config,
      careerStartYear: undefined,
      ciWindowDays: undefined,
      retryBaseDelayMs: undefined
    }

    const emptyCiResult = await collectGitHubMetrics(minimalConfig, {
      token: 'tok',
      now: new Date('2026-12-13T00:00:00Z'),
      fetchImpl: async (url, init) => {
        if (url === 'https://api.github.com/graphql') {
          const body = JSON.parse(init.body)
          if (body.query.includes('UserMetrics')) {
            return jsonResponse({
              data: {
                user: {
                  contributionsCollection: { contributionCalendar: { totalContributions: 10 } }
                },
                upstreamReviews: { issueCount: 0 }
              }
            })
          }
          if (body.query.includes('UpstreamPullRequests')) {
            return jsonResponse({
              data: { search: { issueCount: 0, pageInfo: {} } }
            })
          }
          return jsonResponse({
            data: {
              repositoryOwner: {
                repositories: {
                  pageInfo: { hasNextPage: false },
                  nodes: [{ nameWithOwner: 'ivoputzer/empty', isFork: false, isPrivate: false, stargazerCount: 0, defaultBranchRef: { name: 'main' } }]
                }
              }
            }
          })
        }
        return jsonResponse({})
      }
    })

    equal(emptyCiResult.yearsShipping, 0)
    equal(emptyCiResult.githubOrgs, 1)
    equal(emptyCiResult.ciGreenRate, 0)
    equal(emptyCiResult.medianCiSeconds, 0)

    await rejects(
      () => collectGitHubMetrics(config, {
        token: 'tok',
        fetchImpl: async () => jsonResponse({}, 401, 'Unauthorized')
      }),
      /HTTP 401 Unauthorized/
    )

    await rejects(
      () => collectGitHubMetrics(config, {
        token: 'tok',
        fetchImpl: async () => jsonResponse({ errors: [{ message: 'Bad credentials' }] })
      }),
      /GitHub GraphQL error: Bad credentials/
    )

    await rejects(
      () => collectGitHubMetrics(config, {
        token: 'tok',
        fetchImpl: async (_url, init) => {
          const body = JSON.parse(init.body)
          if (body.query.includes('UserMetrics')) {
            return jsonResponse({ data: { user: null, upstreamReviews: { issueCount: 0 } } })
          }
          if (body.query.includes('UpstreamPullRequests')) {
            return jsonResponse({ data: { search: { issueCount: 0, pageInfo: {} } } })
          }
          return jsonResponse({
            data: { repositoryOwner: { repositories: { pageInfo: { hasNextPage: false } } } }
          })
        }
      }),
      /GitHub user not found: ivoputzer/
    )

    await rejects(
      () => collectGitHubMetrics(config, {
        token: 'tok',
        fetchImpl: async (_url, init) => {
          const body = JSON.parse(init.body)
          if (body.query.includes('UserMetrics')) {
            return jsonResponse({
              data: {
                user: { contributionsCollection: { contributionCalendar: { totalContributions: 1 } } },
                upstreamReviews: { issueCount: 0 }
              }
            })
          }
          if (body.query.includes('UpstreamPullRequests')) {
            return jsonResponse({ data: { search: { issueCount: 0, pageInfo: {} } } })
          }
          return jsonResponse({ data: { repositoryOwner: null } })
        }
      }),
      /GitHub owner not found/
    )
  })
})

describe('collectNpmMetrics', () => {
  it('batches unscoped downloads, discovers npm orgs, merges org packages, and retries HTTP 429', async () => {
    const customConfig = {
      ...config,
      npmOrgs: ['codin-gg', 'unregistered-org'],
      runtimeDepsIgnoreList: ['ignored-pkg'],
      retryBaseDelayMs: 1
    }

    const requestedUrls = []
    let rateLimitedCalls = 0

    const fetchMock = async (url) => {
      requestedUrls.push(url)

      if (url === 'https://registry.npmjs.org/-/v1/search?text=maintainer:ivoputzer&size=250') {
        return jsonResponse({
          total: 5,
          objects: [
            { package: { name: '@codin-gg/ctx' } },
            { package: { name: '@quecto/test' } },
            { package: { name: '@ivoputzer/personal-scoped' } },
            { package: { name: 'deprecated-pkg' } },
            { package: { name: 'ignored-pkg' } }
          ]
        })
      }

      if (url === 'https://registry.npmjs.org/-/org/codin-gg/package') {
        return jsonResponse({ '@codin-gg/ctx': 'write', '@codin-gg/team-pkg': 'write' })
      }
      if (url === 'https://registry.npmjs.org/-/org/quecto/package') {
        return jsonResponse({ '@quecto/test': 'write' })
      }
      if (url === 'https://registry.npmjs.org/-/org/unregistered-org/package') {
        return jsonResponse({ code: 'ResourceNotFound' }, 404, 'Not Found')
      }

      if (url === 'https://api.npmjs.org/downloads/point/last-year/@codin-gg%2Fctx') {
        rateLimitedCalls += 1
        if (rateLimitedCalls === 1) {
          return jsonResponse({ error: 'rate limited' }, 429, 'Too Many Requests')
        }
        if (rateLimitedCalls === 2) {
          return jsonResponse({ error: 'rate limited' }, 429, 'Too Many Requests', { 'retry-after': '0.001' })
        }
        return jsonResponse({ downloads: 40_000 })
      }
      if (url === 'https://api.npmjs.org/downloads/point/last-year/@quecto%2Ftest') {
        return jsonResponse({ downloads: 500 })
      }
      if (url === 'https://api.npmjs.org/downloads/point/last-year/@codin-gg%2Fteam-pkg') {
        return jsonResponse({ downloads: 1_000 })
      }
      if (url === 'https://api.npmjs.org/downloads/point/last-year/@ivoputzer%2Fpersonal-scoped') {
        return jsonResponse({ error: 'not found' }, 404, 'Not Found')
      }
      if (url === 'https://api.npmjs.org/downloads/point/last-year/deprecated-pkg,ignored-pkg') {
        return jsonResponse({
          'deprecated-pkg': { downloads: 8_210 },
          'ignored-pkg': null,
          'empty-entry': {}
        })
      }

      if (url === 'https://api.npmjs.org/downloads/point/last-week/@codin-gg%2Fctx') {
        return jsonResponse({ downloads: 900 })
      }
      if (url === 'https://api.npmjs.org/downloads/point/last-week/@quecto%2Ftest') {
        return jsonResponse({ downloads: 25 })
      }
      if (url === 'https://api.npmjs.org/downloads/point/last-week/@codin-gg%2Fteam-pkg') {
        return jsonResponse({ downloads: 75 })
      }
      if (url === 'https://api.npmjs.org/downloads/point/last-week/@ivoputzer%2Fpersonal-scoped') {
        return jsonResponse({})
      }
      if (url === 'https://api.npmjs.org/downloads/point/last-week/deprecated-pkg,ignored-pkg') {
        return jsonResponse({ error: 'not found' }, 404, 'Not Found')
      }

      if (url === 'https://registry.npmjs.org/@codin-gg%2Fctx/latest') {
        return jsonResponse({
          name: '@codin-gg/ctx',
          type: 'module',
          exports: './src/index.js',
          dist: {
            unpackedSize: 25_000,
            attestations: { provenance: { predicateType: 'https://slsa.dev/provenance/v1' } }
          }
        })
      }
      if (url === 'https://registry.npmjs.org/@quecto%2Ftest/latest') {
        return jsonResponse({
          name: '@quecto/test',
          type: 'module',
          dist: { unpackedSize: 5_000 }
        })
      }
      if (url === 'https://registry.npmjs.org/@ivoputzer%2Fpersonal-scoped/latest') {
        return jsonResponse({ name: '@ivoputzer/personal-scoped' })
      }
      if (url === 'https://registry.npmjs.org/deprecated-pkg/latest') {
        return jsonResponse({
          name: 'deprecated-pkg',
          deprecated: 'No longer maintained',
          dependencies: { old: '1.0.0' },
          dist: { unpackedSize: 999_999 }
        })
      }
      if (url === 'https://registry.npmjs.org/@codin-gg%2Fteam-pkg/latest') {
        return jsonResponse({
          name: '@codin-gg/team-pkg',
          exports: './index.mjs',
          dependencies: {
            '@codin-gg/ctx': '^0.2.0',
            'ext-a': '^1.0.0',
            'missing-dep': '^1.0.0'
          }
        })
      }
      if (url === 'https://registry.npmjs.org/ext-a/latest') {
        return jsonResponse({
          name: 'ext-a',
          dependencies: {
            'ext-b-alias': 'npm:ext-b@^2.0.0'
          }
        })
      }
      if (url === 'https://registry.npmjs.org/ext-b/latest') {
        return jsonResponse({
          name: 'ext-b',
          dependencies: {
            'ext-a': '^1.0.0',
            'ext-c': '^1.0.0'
          }
        })
      }
      if (url === 'https://registry.npmjs.org/ext-c/latest') {
        return jsonResponse({ name: 'ext-c' })
      }
      if (url === 'https://registry.npmjs.org/missing-dep/latest') {
        return jsonResponse({ error: 'not found' }, 404, 'Not Found')
      }

      throw new Error(`Unexpected URL: ${url}`)
    }

    const result = await collectNpmMetrics(customConfig, { fetchImpl: fetchMock })
    deepEqual(result, {
      npmOrgs: 2,
      npmPackages: 6,
      activePackages: 4,
      npmWeeklyDownloads: 1_000,
      npmDownloads: 49_710,
      installSize: 30_000,
      zeroDepPackages: 3,
      runtimeDeps: 3,
      transitiveDeps: 3,
      esmPackages: 3,
      npmProvenance: 1
    })
    equal(rateLimitedCalls, 3)
    ok(!requestedUrls.includes('https://registry.npmjs.org/ignored-pkg/latest'))
    ok(!requestedUrls.includes('https://registry.npmjs.org/-/org/ivoputzer/package'))
    equal(requestedUrls.filter((u) => u === 'https://registry.npmjs.org/@codin-gg%2Fctx/latest').length, 1)
  })

  it('paginates search results, chunks bulk downloads, and handles single unscoped chunk and persistent 429', async () => {
    const firstPage = Array.from({ length: 250 }, (_, idx) => ({ package: { name: `pkg-${idx}` } }))
    const secondPage = Array.from({ length: 51 }, (_, idx) => ({ package: { name: `pkg-${250 + idx}` } }))

    const fetchMock = async (url) => {
      if (url === 'https://registry.npmjs.org/-/v1/search?text=maintainer:ivoputzer&size=250') {
        return jsonResponse({ total: 301, objects: firstPage })
      }
      if (url === 'https://registry.npmjs.org/-/v1/search?text=maintainer:ivoputzer&size=250&from=250') {
        return jsonResponse({ objects: secondPage })
      }
      if (url.startsWith('https://registry.npmjs.org/-/org/')) {
        return jsonResponse({}, 404, 'Not Found')
      }
      if (url.startsWith('https://api.npmjs.org/downloads/point/last-year/')) {
        const segment = url.slice('https://api.npmjs.org/downloads/point/last-year/'.length)
        const names = segment.split(',')
        if (names.length === 1) {
          return jsonResponse({ downloads: 1 })
        }
        return jsonResponse(Object.fromEntries(names.map((n) => [n, { downloads: 1 }])))
      }
      if (url.startsWith('https://api.npmjs.org/downloads/point/last-week/')) {
        const segment = url.slice('https://api.npmjs.org/downloads/point/last-week/'.length)
        const names = segment.split(',')
        if (names.length === 1) {
          return jsonResponse({ downloads: 2 })
        }
        return jsonResponse(Object.fromEntries(names.map((n) => [n, { downloads: 2 }])))
      }
      if (url.endsWith('/latest')) {
        return jsonResponse({})
      }
      throw new Error(`Unexpected URL: ${url}`)
    }

    const result = await collectNpmMetrics({ ...config, npmOrgs: undefined, retryBaseDelayMs: undefined }, { fetchImpl: fetchMock })
    equal(result.npmOrgs, 0)
    equal(result.npmPackages, 301)
    equal(result.activePackages, 301)
    equal(result.npmWeeklyDownloads, 602)
    equal(result.npmDownloads, 301)
    equal(result.zeroDepPackages, 301)

    await rejects(
      () => collectNpmMetrics({ ...config, retryBaseDelayMs: 1 }, {
        fetchImpl: async () => jsonResponse({}, 429, 'Too Many Requests')
      }),
      /HTTP 429 Too Many Requests/
    )
  })

  it('handles empty search responses without objects field', async () => {
    const result = await collectNpmMetrics(config, {
      fetchImpl: async (url) => {
        if (url.startsWith('https://registry.npmjs.org/-/org/')) {
          return jsonResponse({}, 404, 'Not Found')
        }
        return jsonResponse({})
      }
    })
    deepEqual(result, {
      npmOrgs: 0,
      npmPackages: 0,
      activePackages: 0,
      npmWeeklyDownloads: 0,
      npmDownloads: 0,
      installSize: 0,
      zeroDepPackages: 0,
      runtimeDeps: 0,
      transitiveDeps: 0,
      esmPackages: 0,
      npmProvenance: 0
    })
  })
})

describe('collectStackOverflowMetrics', () => {
  it('extracts reputation matching display_name case-insensitively', async () => {
    const result = await collectStackOverflowMetrics({ ...config, retryBaseDelayMs: undefined }, {
      fetchImpl: async (url) => {
        equal(url, 'https://api.stackexchange.com/2.3/users/ivoputzer?site=stackoverflow')
        return jsonResponse({
          items: [
            { display_name: 'other', reputation: 10 },
            { display_name: 'IvoPutzer', reputation: 2345 }
          ]
        })
      }
    })
    deepEqual(result, { stackoverflow: 2345 })
  })

  it('falls back to ?inname= query on HTTP 400 and throws if user is missing', async () => {
    const urls = []
    const result = await collectStackOverflowMetrics(config, {
      fetchImpl: async (url) => {
        urls.push(url)
        if (url.includes('/users/ivoputzer')) {
          return jsonResponse({ error_id: 400 }, 400, 'Bad Request')
        }
        return jsonResponse({
          items: [{ display_name: 'ivoputzer', reputation: 512 }]
        })
      }
    })

    deepEqual(result, { stackoverflow: 512 })
    deepEqual(urls, [
      'https://api.stackexchange.com/2.3/users/ivoputzer?site=stackoverflow',
      'https://api.stackexchange.com/2.3/users?inname=ivoputzer&site=stackoverflow'
    ])

    await rejects(
      () => collectStackOverflowMetrics(config, {
        fetchImpl: async () => jsonResponse({})
      }),
      /Stack Overflow user not found: ivoputzer/
    )
  })
})

describe('collectBlogMetrics and collectMetrics', () => {
  it('fetches llms.txt and extracts total articles and latestArticle', async () => {
    const fetchMock = async (url) => {
      equal(url, 'https://ivoputzer.github.io/llms.txt')
      return textResponse([
        '## Blog',
        '- [Latest Post](https://ivoputzer.github.io/blog/2026/latest/) (2026-12-01): Summary.',
        '- [Second Post](https://ivoputzer.github.io/blog/2025/second/) (2025-10-02): Summary.',
        '- [First Post](https://ivoputzer.github.io/blog/2024/first/) (2024-03-14): Summary.'
      ].join('\n'))
    }

    const result = await collectBlogMetrics({ ...config, retryBaseDelayMs: undefined }, { fetchImpl: fetchMock })
    deepEqual(result, {
      articles: 3,
      latestArticle: {
        title: 'Latest Post',
        url: 'https://ivoputzer.github.io/blog/2026/latest/',
        publishedAt: '2026-12-01'
      }
    })

    await rejects(
      () => collectBlogMetrics(config, {
        fetchImpl: async () => textResponse('Down', 502, 'Bad Gateway')
      }),
      /HTTP 502 Bad Gateway/
    )
  })

  it('collects all metrics concurrently via mocked globalThis.fetch', async () => {
    const originalFetch = globalThis.fetch
    process.env.GH_STATS_TOKEN = 'stats-token'

    globalThis.fetch = async (url, init) => {
      if (url === 'https://api.github.com/graphql') {
        const body = JSON.parse(init.body)
        if (body.query.includes('UserMetrics')) {
          return jsonResponse({
            data: {
              user: {
                createdAt: '2013-01-01T00:00:00Z',
                organizations: { totalCount: 5, nodes: [{ login: 'codin-gg' }] },
                contributionsCollection: { contributionCalendar: { totalContributions: 980 } }
              },
              upstreamReviews: { issueCount: 12 }
            }
          })
        }
        if (body.query.includes('UpstreamPullRequests')) {
          return jsonResponse({
            data: {
              search: {
                issueCount: 19,
                pageInfo: { hasNextPage: false, endCursor: null },
                nodes: [{ repository: { nameWithOwner: 'nodejs/node' } }]
              }
            }
          })
        }
        return jsonResponse({
          data: {
            repositoryOwner: {
              repositories: {
                pageInfo: { hasNextPage: false, endCursor: null },
                nodes: [{ isFork: false, isPrivate: false, stargazerCount: 60 }]
              }
            }
          }
        })
      }

      if (url.startsWith('https://registry.npmjs.org/-/v1/search')) {
        return jsonResponse({ total: 1, objects: [{ package: { name: '@codin-gg/ctx' } }] })
      }
      if (url === 'https://registry.npmjs.org/-/org/codin-gg/package') {
        return jsonResponse({ '@codin-gg/ctx': 'write' })
      }
      if (url === 'https://registry.npmjs.org/-/org/quecto/package') {
        return jsonResponse({}, 404, 'Not Found')
      }
      if (url.startsWith('https://api.npmjs.org/downloads/point/last-year/')) {
        return jsonResponse({ downloads: 1500 })
      }
      if (url.startsWith('https://api.npmjs.org/downloads/point/last-week/')) {
        return jsonResponse({ downloads: 120 })
      }
      if (url.endsWith('/latest')) {
        return jsonResponse({
          name: '@codin-gg/ctx',
          type: 'module',
          dist: { unpackedSize: 25_103, attestations: {} }
        })
      }
      if (url.startsWith('https://api.stackexchange.com/2.3/users')) {
        return jsonResponse({ items: [{ display_name: 'ivoputzer', reputation: 1100 }] })
      }
      if (url === 'https://ivoputzer.github.io/llms.txt') {
        return textResponse('- [Hello](https://ivoputzer.github.io/blog/2026/hello/) (2026-12-01): Post.')
      }
      throw new Error(`Unexpected live fetch: ${url}`)
    }

    try {
      const metrics = await collectMetrics({ now: new Date('2026-12-13T00:00:00Z') })
      deepEqual(metrics, {
        yearsShipping: 14,
        githubOrgs: 5,
        contributions: 980,
        totalContributions: 980,
        upstreamPrs: 19,
        upstreamRepos: 1,
        upstreamReviews: 12,
        stars: 120,
        ciGreenRate: 0,
        medianCiSeconds: 0,
        npmOrgs: 1,
        npmPackages: 1,
        activePackages: 1,
        npmWeeklyDownloads: 120,
        npmDownloads: 1500,
        installSize: 25_103,
        zeroDepPackages: 1,
        runtimeDeps: 0,
        transitiveDeps: 0,
        esmPackages: 1,
        npmProvenance: 1,
        stackoverflow: 1100,
        articles: 1,
        latestArticle: {
          title: 'Hello',
          url: 'https://ivoputzer.github.io/blog/2026/hello/',
          publishedAt: '2026-12-01'
        }
      })
    } finally {
      globalThis.fetch = originalFetch
      delete process.env.GH_STATS_TOKEN
    }
  })
})
