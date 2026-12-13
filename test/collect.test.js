import { describe, it, beforeEach, afterEach } from 'node:test'
import { deepEqual, equal, ok, rejects } from 'node:assert/strict'
import { config } from '../src/config.js'
import {
  encodePackageName,
  resolveDependencyName,
  parseBlogMetrics,
  collectGitHubMetrics,
  collectNpmMetrics,
  collectStackOverflowMetrics,
  collectBlogMetrics,
  collectMetrics
} from '../src/collect.js'

function jsonResponse (body, status = 200, statusText = 'OK') {
  return new Response(JSON.stringify(body), {
    status,
    statusText,
    headers: { 'Content-Type': 'application/json' }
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
  it('encodes scoped and unscoped npm package names and resolves npm: aliases', () => {
    equal(encodePackageName('@codin-gg/ctx'), '@codin-gg%2Fctx')
    equal(encodePackageName('plain-pkg'), 'plain-pkg')
    equal(resolveDependencyName('ws', '^8.18.0'), 'ws')
    equal(resolveDependencyName('wrap-ansi-cjs', 'npm:wrap-ansi@^7.0.0'), 'wrap-ansi')
    equal(resolveDependencyName('ctx-alias', 'npm:@codin-gg/ctx@^0.2.0'), '@codin-gg/ctx')
    equal(resolveDependencyName('bare-alias', 'npm:bare-pkg'), 'bare-pkg')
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

  it('queries 1y contributions, all-time contributions, merged upstream PRs, and paginated stars', async () => {
    process.env.GITHUB_TOKEN = 'env-token'
    const calls = []

    const fetchMock = async (url, init) => {
      calls.push({ url, init })
      const body = JSON.parse(init.body)

      if (body.query.includes('UserMetrics')) {
        equal(body.variables.login, 'ivoputzer')
        equal(
          body.variables.prQuery,
          'author:ivoputzer is:pr is:merged -user:ivoputzer -org:codin-gg'
        )
        return jsonResponse({
          data: {
            user: {
              contributionsCollection: {
                contributionYears: [2026, 2025, 2024],
                contributionCalendar: { totalContributions: 1215 }
              }
            },
            upstreamPrs: { issueCount: 37 }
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

      if (body.variables.login === 'ivoputzer' && body.variables.cursor === null) {
        return jsonResponse({
          data: {
            repositoryOwner: {
              repositories: {
                pageInfo: { hasNextPage: true, endCursor: 'cursor-1' },
                nodes: [
                  { isFork: false, isPrivate: false, stargazerCount: 100 },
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
                  { isFork: false, isPrivate: false, stargazerCount: 50 }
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
                  { isFork: false, isPrivate: false, stargazerCount: 75 }
                ]
              }
            }
          }
        })
      }

      throw new Error('Unexpected GraphQL call')
    }

    const result = await collectGitHubMetrics(config, { fetchImpl: fetchMock })
    deepEqual(result, {
      contributions: 1215,
      totalContributions: 2820,
      upstreamPrs: 37,
      stars: 225
    })
    equal(calls.length, 5)
    equal(calls[0].init.headers.Authorization, 'Bearer env-token')
    equal(calls[0].init.headers['User-Agent'], config.userAgent)
    ok(calls[0].init.signal instanceof AbortSignal)
  })

  it('handles GraphQL errors, missing user, missing owner, and HTTP failures', async () => {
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
            return jsonResponse({ data: { user: null, upstreamPrs: { issueCount: 0 } } })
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
                upstreamPrs: { issueCount: 0 }
              }
            })
          }
          return jsonResponse({ data: { repositoryOwner: null } })
        }
      }),
      /GitHub owner not found/
    )
  })
})

describe('collectNpmMetrics', () => {
  it('aggregates supply-chain, install size, ESM, provenance, and transitive dependency metrics', async () => {
    const customConfig = {
      ...config,
      runtimeDepsIgnoreList: ['ignored-pkg']
    }

    const requestedUrls = []
    const fetchMock = async (url) => {
      requestedUrls.push(url)

      if (url === 'https://registry.npmjs.org/-/v1/search?text=maintainer:ivoputzer&size=250') {
        return jsonResponse({
          total: 4,
          objects: [
            { package: { name: '@codin-gg/ctx' } },
            { package: { name: 'deprecated-pkg' } },
            { package: { name: 'ignored-pkg' } },
            { package: { name: 'wrapper-pkg' } }
          ]
        })
      }

      if (url === 'https://api.npmjs.org/downloads/point/last-year/@codin-gg%2Fctx') {
        return jsonResponse({ downloads: 40_000 })
      }
      if (url === 'https://api.npmjs.org/downloads/point/last-year/deprecated-pkg') {
        return jsonResponse({ downloads: 8_210 })
      }
      if (url === 'https://api.npmjs.org/downloads/point/last-year/ignored-pkg') {
        return jsonResponse({})
      }
      if (url === 'https://api.npmjs.org/downloads/point/last-year/wrapper-pkg') {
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
      if (url === 'https://registry.npmjs.org/deprecated-pkg/latest') {
        return jsonResponse({
          name: 'deprecated-pkg',
          deprecated: 'No longer maintained',
          dependencies: { old: '1.0.0' },
          dist: { unpackedSize: 999_999 }
        })
      }
      if (url === 'https://registry.npmjs.org/wrapper-pkg/latest') {
        return jsonResponse({
          name: 'wrapper-pkg',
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
      npmPackages: 4,
      activePackages: 2,
      npmDownloads: 48_210,
      installSize: 25_000,
      zeroDepPackages: 1,
      runtimeDeps: 3,
      transitiveDeps: 3,
      esmPackages: 2,
      npmProvenance: 1
    })
    ok(!requestedUrls.includes('https://registry.npmjs.org/ignored-pkg/latest'))
    equal(requestedUrls.filter((u) => u === 'https://registry.npmjs.org/@codin-gg%2Fctx/latest').length, 1)
  })

  it('paginates search results when total exceeds page size', async () => {
    const firstPage = Array.from({ length: 250 }, (_, idx) => ({ package: { name: `pkg-${idx}` } }))
    const secondPage = [{ package: { name: 'pkg-250' } }]

    const fetchMock = async (url) => {
      if (url === 'https://registry.npmjs.org/-/v1/search?text=maintainer:ivoputzer&size=250') {
        return jsonResponse({ total: 251, objects: firstPage })
      }
      if (url === 'https://registry.npmjs.org/-/v1/search?text=maintainer:ivoputzer&size=250&from=250') {
        return jsonResponse({ objects: secondPage })
      }
      if (url.startsWith('https://api.npmjs.org/downloads/point/last-year/')) {
        return jsonResponse({ downloads: 1 })
      }
      if (url.endsWith('/latest')) {
        return jsonResponse({})
      }
      throw new Error(`Unexpected URL: ${url}`)
    }

    const result = await collectNpmMetrics(config, { fetchImpl: fetchMock })
    equal(result.npmPackages, 251)
    equal(result.activePackages, 251)
    equal(result.npmDownloads, 251)
    equal(result.zeroDepPackages, 251)
    equal(result.runtimeDeps, 0)
    equal(result.transitiveDeps, 0)
  })

  it('handles empty search responses without objects field', async () => {
    const result = await collectNpmMetrics(config, {
      fetchImpl: async () => jsonResponse({})
    })
    deepEqual(result, {
      npmPackages: 0,
      activePackages: 0,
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
    const result = await collectStackOverflowMetrics(config, {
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

    const result = await collectBlogMetrics(config, { fetchImpl: fetchMock })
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
              user: { contributionsCollection: { contributionCalendar: { totalContributions: 980 } } },
              upstreamPrs: { issueCount: 19 }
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
      if (url.startsWith('https://api.npmjs.org/downloads/point/last-year/')) {
        return jsonResponse({ downloads: 1500 })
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
      const metrics = await collectMetrics()
      deepEqual(metrics, {
        contributions: 980,
        totalContributions: 980,
        upstreamPrs: 19,
        stars: 120,
        npmPackages: 1,
        activePackages: 1,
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
