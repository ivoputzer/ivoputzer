import { describe, it, beforeEach, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { config } from '../src/config.js'
import {
  encodePackageName,
  countFeedEntries,
  countArticlesFromIndex,
  parseLatestArticle,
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
  it('encodes scoped and unscoped npm package names', () => {
    assert.equal(encodePackageName('@codin-gg/ctx'), '@codin-gg%2Fctx')
    assert.equal(encodePackageName('plain-pkg'), 'plain-pkg')
  })

  it('counts Atom <entry> and RSS <item> elements without false positives', () => {
    const atom = '<feed><entry><title>A</title></entry><entry xml:lang="en"><title>B</title></entry></feed>'
    const rss = '<rss><channel><items>ignored</items><item><title>1</title></item><item rdf:about="x"><title>2</title></item></channel></rss>'
    assert.equal(countFeedEntries(atom), 2)
    assert.equal(countFeedEntries(rss), 2)
    assert.equal(countFeedEntries('<feed></feed>'), 0)
  })

  it('counts blog articles from pretty-printed sitemap, minified sitemap, and llms.txt', () => {
    const prettySitemap = [
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<urlset>',
      '  <url><loc>https://ivoputzer.github.io/</loc></url>',
      '  <url><loc>https://ivoputzer.github.io/blog/2025/first-post/</loc></url>',
      '  <url><loc>https://ivoputzer.github.io/blog/2026/second-post/</loc></url>',
      '</urlset>'
    ].join('\n')
    const minifiedSitemap = '<urlset><url><loc>https://ivoputzer.github.io/</loc></url><url><loc>https://ivoputzer.github.io/blog/2024/a/</loc></url><url><loc>https://ivoputzer.github.io/blog/2026/b/</loc></url><url><loc>https://ivoputzer.github.io/blog/2026/c/</loc></url></urlset>'
    const llmsTxt = [
      '# Ivo Putzer',
      '- [First](https://ivoputzer.github.io/blog/2025/first-post/)',
      '- [Second](https://ivoputzer.github.io/blog/2026/second-post/)',
      '- [About](https://ivoputzer.github.io/about/)'
    ].join('\n')

    assert.equal(countArticlesFromIndex(prettySitemap), 2)
    assert.equal(countArticlesFromIndex(minifiedSitemap), 3)
    assert.equal(countArticlesFromIndex(llmsTxt), 2)
  })

  it('parses latest article from Atom and RSS feeds', () => {
    const atom = `
      <feed>
        <link rel="self" href="https://ivoputzer.github.io/feed.xml" />
        <entry>
          <title>Zero &amp; Minimal &quot;Primitives&quot; &lt;2026&gt; &#39;Now&#39; &apos;Here&apos;</title>
          <link rel="self" href="https://ivoputzer.github.io/feed.xml" />
          <link rel="alternate" href="https://ivoputzer.github.io/blog/2026/primitives/" />
          <published>2026-11-10T00:00:00Z</published>
        </entry>
      </feed>
    `
    assert.deepEqual(parseLatestArticle(atom), {
      title: 'Zero & Minimal "Primitives" <2026> \'Now\' \'Here\'',
      url: 'https://ivoputzer.github.io/blog/2026/primitives/',
      publishedAt: '2026-11-10T00:00:00Z'
    })

    const atomNoRel = `
      <feed>
        <entry>
          <title>Plain Link</title>
          <link href="https://ivoputzer.github.io/blog/2026/plain/" />
          <updated>2026-12-01T00:00:00Z</updated>
        </entry>
      </feed>
    `
    assert.deepEqual(parseLatestArticle(atomNoRel), {
      title: 'Plain Link',
      url: 'https://ivoputzer.github.io/blog/2026/plain/',
      publishedAt: '2026-12-01T00:00:00Z'
    })

    const rss = `
      <rss><channel>
        <item>
          <title><![CDATA[Native ESM FTW]]></title>
          <link>https://ivoputzer.github.io/blog/2026/esm/</link>
          <pubDate>Sun, 06 Dec 2026 10:00:00 GMT</pubDate>
        </item>
      </channel></rss>
    `
    assert.deepEqual(parseLatestArticle(rss), {
      title: 'Native ESM FTW',
      url: 'https://ivoputzer.github.io/blog/2026/esm/',
      publishedAt: 'Sun, 06 Dec 2026 10:00:00 GMT'
    })

    const minimalEntry = '<feed><entry><title>Title Only</title><link></link><published></published></entry></feed>'
    assert.deepEqual(parseLatestArticle(minimalEntry), {
      title: 'Title Only',
      url: null,
      publishedAt: null
    })

    const noLinkNoDate = '<feed><entry><title>Bare</title></entry></feed>'
    assert.deepEqual(parseLatestArticle(noLinkNoDate), {
      title: 'Bare',
      url: null,
      publishedAt: null
    })

    assert.equal(parseLatestArticle('<feed></feed>'), null)
    assert.equal(parseLatestArticle('<feed><entry><title>   </title></entry></feed>'), null)
    assert.equal(parseLatestArticle('<feed><entry><id>1</id></entry></feed>'), null)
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
    await assert.rejects(
      () => collectGitHubMetrics(config, { fetchImpl: async () => jsonResponse({}) }),
      /Missing GitHub token/
    )
  })

  it('queries contributions, merged upstream PRs, and paginated stars across user and orgs', async () => {
    process.env.GITHUB_TOKEN = 'env-token'
    const calls = []

    const fetchMock = async (url, init) => {
      calls.push({ url, init })
      const body = JSON.parse(init.body)

      if (body.query.includes('UserMetrics')) {
        assert.equal(body.variables.login, 'ivoputzer')
        assert.equal(
          body.variables.prQuery,
          'author:ivoputzer is:pr is:merged -user:ivoputzer -org:codin-gg'
        )
        return jsonResponse({
          data: {
            user: {
              contributionsCollection: {
                contributionCalendar: { totalContributions: 1420 }
              }
            },
            upstreamPrs: { issueCount: 37 }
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
    assert.deepEqual(result, {
      contributions: 1420,
      upstreamPrs: 37,
      stars: 225
    })
    assert.equal(calls.length, 4)
    assert.equal(calls[0].init.headers.Authorization, 'Bearer env-token')
    assert.equal(calls[0].init.headers['User-Agent'], config.userAgent)
    assert.ok(calls[0].init.signal instanceof AbortSignal)
  })

  it('handles GraphQL errors, missing user, missing owner, and HTTP failures', async () => {
    await assert.rejects(
      () => collectGitHubMetrics(config, {
        token: 'tok',
        fetchImpl: async () => jsonResponse({}, 401, 'Unauthorized')
      }),
      /HTTP 401 Unauthorized/
    )

    await assert.rejects(
      () => collectGitHubMetrics(config, {
        token: 'tok',
        fetchImpl: async () => jsonResponse({ errors: [{ message: 'Bad credentials' }] })
      }),
      /GitHub GraphQL error: Bad credentials/
    )

    await assert.rejects(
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

    await assert.rejects(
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
  it('aggregates packages, last-year downloads, and non-deprecated runtime dependencies', async () => {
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
            { package: { name: 'brand-new-pkg' } }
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
      if (url === 'https://api.npmjs.org/downloads/point/last-year/brand-new-pkg') {
        return jsonResponse({ error: 'not found' }, 404, 'Not Found')
      }

      if (url === 'https://registry.npmjs.org/@codin-gg%2Fctx/latest') {
        return jsonResponse({ name: '@codin-gg/ctx', dependencies: { a: '^1.0.0', b: '^2.0.0' } })
      }
      if (url === 'https://registry.npmjs.org/deprecated-pkg/latest') {
        return jsonResponse({
          name: 'deprecated-pkg',
          deprecated: 'No longer maintained',
          dependencies: { old: '1.0.0' }
        })
      }
      if (url === 'https://registry.npmjs.org/brand-new-pkg/latest') {
        return jsonResponse({ name: 'brand-new-pkg' })
      }

      throw new Error(`Unexpected URL: ${url}`)
    }

    const result = await collectNpmMetrics(customConfig, { fetchImpl: fetchMock })
    assert.deepEqual(result, {
      npmPackages: 4,
      npmDownloads: 48_210,
      runtimeDeps: 2
    })
    assert.ok(!requestedUrls.includes('https://registry.npmjs.org/ignored-pkg/latest'))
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
    assert.equal(result.npmPackages, 251)
    assert.equal(result.npmDownloads, 251)
    assert.equal(result.runtimeDeps, 0)
  })

  it('handles empty search responses without objects field', async () => {
    const result = await collectNpmMetrics(config, {
      fetchImpl: async () => jsonResponse({})
    })
    assert.deepEqual(result, { npmPackages: 0, npmDownloads: 0, runtimeDeps: 0 })
  })
})

describe('collectStackOverflowMetrics', () => {
  it('extracts reputation matching display_name case-insensitively', async () => {
    const result = await collectStackOverflowMetrics(config, {
      fetchImpl: async (url) => {
        assert.equal(url, 'https://api.stackexchange.com/2.3/users/ivoputzer?site=stackoverflow')
        return jsonResponse({
          items: [
            { display_name: 'other', reputation: 10 },
            { display_name: 'IvoPutzer', reputation: 2345 }
          ]
        })
      }
    })
    assert.deepEqual(result, { stackoverflow: 2345 })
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

    assert.deepEqual(result, { stackoverflow: 512 })
    assert.deepEqual(urls, [
      'https://api.stackexchange.com/2.3/users/ivoputzer?site=stackoverflow',
      'https://api.stackexchange.com/2.3/users?inname=ivoputzer&site=stackoverflow'
    ])

    await assert.rejects(
      () => collectStackOverflowMetrics(config, {
        fetchImpl: async () => jsonResponse({})
      }),
      /Stack Overflow user not found: ivoputzer/
    )
  })
})

describe('collectBlogMetrics and collectMetrics', () => {
  it('uses sitemap/llms index for total articles and Atom feed for latestArticle with fallbacks', async () => {
    const fetchMock = async (url) => {
      if (url === 'https://ivoputzer.github.io/feed.xml') {
        return textResponse('Not Found', 404, 'Not Found')
      }
      if (url === 'https://ivoputzer.github.io/rss.xml') {
        return textResponse('<rss><channel><item><title>Latest Post</title><link>https://ivoputzer.github.io/blog/2026/latest/</link></item></channel></rss>')
      }
      if (url === 'https://ivoputzer.github.io/sitemap.xml') {
        return textResponse('Service Unavailable', 503, 'Service Unavailable')
      }
      if (url === 'https://ivoputzer.github.io/llms.txt') {
        return textResponse([
          '- https://ivoputzer.github.io/blog/2024/one/',
          '- https://ivoputzer.github.io/blog/2025/two/',
          '- https://ivoputzer.github.io/blog/2026/latest/'
        ].join('\n'))
      }
      throw new Error(`Unexpected URL: ${url}`)
    }

    const result = await collectBlogMetrics(config, { fetchImpl: fetchMock })
    assert.deepEqual(result, {
      articles: 3,
      latestArticle: {
        title: 'Latest Post',
        url: 'https://ivoputzer.github.io/blog/2026/latest/',
        publishedAt: null
      }
    })
  })

  it('falls back to feed entry count when articleCountUrls is empty and errors when all URLs fail', async () => {
    const feedOnlyConfig = {
      ...config,
      articleCountUrls: undefined
    }
    const result = await collectBlogMetrics(feedOnlyConfig, {
      fetchImpl: async () => textResponse('<feed><entry><title>A</title></entry><entry><title>B</title></entry></feed>')
    })
    assert.equal(result.articles, 2)

    await assert.rejects(
      () => collectBlogMetrics({ ...config, feedUrls: ['   '] }, {
        fetchImpl: async () => textResponse('')
      }),
      /No feed URLs configured/
    )

    await assert.rejects(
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
        return jsonResponse({ name: '@codin-gg/ctx', dependencies: {} })
      }
      if (url.startsWith('https://api.stackexchange.com/2.3/users')) {
        return jsonResponse({ items: [{ display_name: 'ivoputzer', reputation: 1100 }] })
      }
      if (url === 'https://ivoputzer.github.io/feed.xml') {
        return textResponse('<feed><entry><title>Hello</title><link href="https://ivoputzer.github.io/blog/2026/hello/"/></entry></feed>')
      }
      if (url === 'https://ivoputzer.github.io/sitemap.xml') {
        return textResponse('<urlset><url><loc>https://ivoputzer.github.io/blog/2026/hello/</loc></url></urlset>')
      }
      throw new Error(`Unexpected live fetch: ${url}`)
    }

    try {
      const metrics = await collectMetrics()
      assert.deepEqual(metrics, {
        contributions: 980,
        upstreamPrs: 19,
        stars: 120,
        npmPackages: 1,
        npmDownloads: 1500,
        runtimeDeps: 0,
        stackoverflow: 1100,
        articles: 1,
        latestArticle: {
          title: 'Hello',
          url: 'https://ivoputzer.github.io/blog/2026/hello/',
          publishedAt: null
        }
      })
    } finally {
      globalThis.fetch = originalFetch
      delete process.env.GH_STATS_TOKEN
    }
  })
})
