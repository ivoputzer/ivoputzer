import { config as defaultConfig } from './config.js'

const USER_SUMMARY_QUERY = `
  query UserMetrics($login: String!, $prQuery: String!) {
    user(login: $login) {
      contributionsCollection {
        contributionCalendar {
          totalContributions
        }
      }
    }
    upstreamPrs: search(query: $prQuery, type: ISSUE) {
      issueCount
    }
  }
`

const OWNER_REPOS_QUERY = `
  query OwnerRepositories($login: String!, $cursor: String) {
    repositoryOwner(login: $login) {
      repositories(
        first: 100
        after: $cursor
        ownerAffiliations: [OWNER]
        isFork: false
        privacy: PUBLIC
      ) {
        pageInfo {
          hasNextPage
          endCursor
        }
        nodes {
          isFork
          isPrivate
          stargazerCount
        }
      }
    }
  }
`

const XML_ENTITIES = {
  '&amp;': '&',
  '&lt;': '<',
  '&gt;': '>',
  '&quot;': '"',
  '&#39;': "'",
  '&apos;': "'"
}

export function encodePackageName (name) {
  return encodeURIComponent(name).replace(/^%40/, '@')
}

export function countFeedEntries (xml) {
  return (xml.match(/<(?:entry|item)(?=[\s>])/gi) ?? []).length
}

export function countArticlesFromIndex (text, pattern = defaultConfig.articleUrlPattern) {
  const locMatches = [...text.matchAll(/<loc>([^<]+)<\/loc>/gi)]
  if (locMatches.length > 0) {
    return locMatches.filter((match) => pattern.test(match[1])).length
  }

  return text
    .split(/\r?\n/)
    .filter((line) => pattern.test(line))
    .length
}

function cleanXmlText (raw) {
  return raw
    .replace(/^<!\[CDATA\[([\s\S]*?)\]\]>$/, '$1')
    .replace(/&(?:amp|lt|gt|quot|#39|apos);/g, (entity) => XML_ENTITIES[entity])
    .trim()
}

export function parseLatestArticle (xml) {
  const blockMatch = xml.match(/<(entry|item)(?=[\s>])[^>]*>([\s\S]*?)<\/\1>/i)
  if (!blockMatch) {
    return null
  }

  const block = blockMatch[2]
  const titleMatch = block.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i)
  const title = titleMatch ? cleanXmlText(titleMatch[1].trim()) : ''
  if (!title) {
    return null
  }

  let url = null
  const atomLinks = [...block.matchAll(/<link\b([^>]*?)\/?>/gi)]
  for (const linkMatch of atomLinks) {
    const attrs = linkMatch[1]
    const hrefMatch = attrs.match(/\bhref=["']([^"']+)["']/i)
    const relMatch = attrs.match(/\brel=["']([^"']+)["']/i)
    if (hrefMatch && (!relMatch || relMatch[1].toLowerCase() === 'alternate')) {
      url = cleanXmlText(hrefMatch[1])
      break
    }
  }

  if (!url) {
    const rssLinkMatch = block.match(/<link\b[^>]*>([\s\S]*?)<\/link>/i)
    if (rssLinkMatch) {
      url = cleanXmlText(rssLinkMatch[1].trim()) || null
    }
  }

  const dateMatch = block.match(/<(?:published|updated|pubDate)\b[^>]*>([\s\S]*?)<\/(?:published|updated|pubDate)>/i)
  const publishedAt = dateMatch ? (cleanXmlText(dateMatch[1].trim()) || null) : null

  return { title, url, publishedAt }
}

async function request (url, {
  fetchImpl,
  timeoutMs,
  userAgent,
  method = 'GET',
  headers = {},
  body,
  allowStatuses = []
}) {
  const response = await fetchImpl(url, {
    method,
    headers: {
      'User-Agent': userAgent,
      ...headers
    },
    body,
    signal: AbortSignal.timeout(timeoutMs)
  })

  if (!response.ok && !allowStatuses.includes(response.status)) {
    throw new Error(`HTTP ${response.status} ${response.statusText} for ${url}`)
  }

  return response
}

export async function collectGitHubMetrics (cfg = defaultConfig, {
  fetchImpl = globalThis.fetch,
  token = process.env.GH_STATS_TOKEN || process.env.GITHUB_TOKEN
} = {}) {
  if (!token) {
    throw new Error('Missing GitHub token: set GH_STATS_TOKEN or GITHUB_TOKEN')
  }

  const prQuery = [
    `author:${cfg.username}`,
    'is:pr',
    'is:merged',
    `-user:${cfg.username}`,
    ...cfg.orgs.map((org) => `-org:${org}`)
  ].join(' ')

  async function graphql (query, variables) {
    const response = await request(cfg.endpoints.githubGraphql, {
      fetchImpl,
      timeoutMs: cfg.requestTimeoutMs,
      userAgent: cfg.userAgent,
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        Accept: 'application/json'
      },
      body: JSON.stringify({ query, variables })
    })

    const payload = await response.json()
    if (Array.isArray(payload.errors) && payload.errors.length > 0) {
      throw new Error(`GitHub GraphQL error: ${payload.errors.map((err) => err.message).join('; ')}`)
    }

    return payload.data
  }

  async function collectOwnerStars (owner) {
    let stars = 0
    let cursor = null
    let hasNextPage = true

    while (hasNextPage) {
      const data = await graphql(OWNER_REPOS_QUERY, { login: owner, cursor })
      const ownerNode = data?.repositoryOwner
      if (!ownerNode) {
        throw new Error(`GitHub owner not found: ${owner}`)
      }

      const { nodes = [], pageInfo } = ownerNode.repositories
      for (const repo of nodes) {
        if (!repo.isFork && !repo.isPrivate) {
          stars += repo.stargazerCount
        }
      }

      hasNextPage = Boolean(pageInfo?.hasNextPage && pageInfo?.endCursor)
      cursor = pageInfo?.endCursor ?? null
    }

    return stars
  }

  const owners = [...new Set([cfg.username, ...cfg.orgs])]
  const [summaryData, ...ownerStars] = await Promise.all([
    graphql(USER_SUMMARY_QUERY, { login: cfg.username, prQuery }),
    ...owners.map((owner) => collectOwnerStars(owner))
  ])

  if (!summaryData?.user) {
    throw new Error(`GitHub user not found: ${cfg.username}`)
  }

  const contributions = summaryData.user.contributionsCollection.contributionCalendar.totalContributions
  const upstreamPrs = summaryData.upstreamPrs.issueCount
  const stars = ownerStars.reduce((sum, count) => sum + count, 0)

  return { contributions, upstreamPrs, stars }
}

export async function collectNpmMetrics (cfg = defaultConfig, {
  fetchImpl = globalThis.fetch
} = {}) {
  const size = 250
  const packageNames = []
  let from = 0
  let total = 0

  while (true) {
    const query = `text=maintainer:${encodeURIComponent(cfg.username)}&size=${size}${from > 0 ? `&from=${from}` : ''}`
    const searchUrl = `${cfg.endpoints.npmSearch}?${query}`
    const searchRes = await request(searchUrl, {
      fetchImpl,
      timeoutMs: cfg.requestTimeoutMs,
      userAgent: cfg.userAgent,
      headers: { Accept: 'application/json' }
    })
    const searchData = await searchRes.json()
    const objects = searchData.objects ?? []

    for (const entry of objects) {
      packageNames.push(entry.package.name)
    }

    total = searchData.total ?? Math.max(total, packageNames.length)

    if (packageNames.length >= total || objects.length < size) {
      break
    }

    from += objects.length
  }

  const ignoreSet = new Set(cfg.runtimeDepsIgnoreList)

  const [downloadCounts, depCounts] = await Promise.all([
    Promise.all(packageNames.map(async (pkgName) => {
      const encoded = encodePackageName(pkgName)
      const res = await request(`${cfg.endpoints.npmDownloads}/${encoded}`, {
        fetchImpl,
        timeoutMs: cfg.requestTimeoutMs,
        userAgent: cfg.userAgent,
        headers: { Accept: 'application/json' },
        allowStatuses: [404]
      })
      if (res.status === 404) {
        return 0
      }
      const data = await res.json()
      return data.downloads ?? 0
    })),
    Promise.all(packageNames.map(async (pkgName) => {
      if (ignoreSet.has(pkgName)) {
        return 0
      }
      const encoded = encodePackageName(pkgName)
      const res = await request(`${cfg.endpoints.npmRegistry}/${encoded}/latest`, {
        fetchImpl,
        timeoutMs: cfg.requestTimeoutMs,
        userAgent: cfg.userAgent,
        headers: { Accept: 'application/json' }
      })
      const manifest = await res.json()
      if (manifest.deprecated) {
        return 0
      }
      return manifest.dependencies ? Object.keys(manifest.dependencies).length : 0
    }))
  ])

  const npmDownloads = downloadCounts.reduce((sum, count) => sum + count, 0)
  const runtimeDeps = depCounts.reduce((sum, count) => sum + count, 0)

  return {
    npmPackages: total,
    npmDownloads,
    runtimeDeps
  }
}

export async function collectStackOverflowMetrics (cfg = defaultConfig, {
  fetchImpl = globalThis.fetch
} = {}) {
  const encodedUser = encodeURIComponent(cfg.username)
  const primaryUrl = `${cfg.endpoints.stackOverflowUsers}/${encodedUser}?site=stackoverflow`
  let response = await request(primaryUrl, {
    fetchImpl,
    timeoutMs: cfg.requestTimeoutMs,
    userAgent: cfg.userAgent,
    headers: { Accept: 'application/json' },
    allowStatuses: [400]
  })

  if (response.status === 400) {
    const fallbackUrl = `${cfg.endpoints.stackOverflowUsers}?inname=${encodedUser}&site=stackoverflow`
    response = await request(fallbackUrl, {
      fetchImpl,
      timeoutMs: cfg.requestTimeoutMs,
      userAgent: cfg.userAgent,
      headers: { Accept: 'application/json' }
    })
  }

  const data = await response.json()
  const target = cfg.username.toLowerCase()
  const match = (data.items ?? []).find((item) => item.display_name?.toLowerCase() === target)

  if (!match) {
    throw new Error(`Stack Overflow user not found: ${cfg.username}`)
  }

  return { stackoverflow: match.reputation }
}

async function fetchFirstOkText (urls, { fetchImpl, timeoutMs, userAgent }) {
  const candidates = urls.map((url) => url.trim()).filter(Boolean)
  if (candidates.length === 0) {
    throw new Error('No feed URLs configured')
  }

  let lastError = null
  for (const url of candidates) {
    const response = await fetchImpl(url, {
      method: 'GET',
      headers: { 'User-Agent': userAgent },
      signal: AbortSignal.timeout(timeoutMs)
    })

    if (response.ok) {
      return response.text()
    }

    lastError = new Error(`HTTP ${response.status} ${response.statusText} for ${url}`)
  }

  throw lastError
}

export async function collectBlogMetrics (cfg = defaultConfig, {
  fetchImpl = globalThis.fetch
} = {}) {
  const hasIndexUrls = (cfg.articleCountUrls ?? []).some((url) => url.trim().length > 0)

  const [feedXml, indexText] = await Promise.all([
    fetchFirstOkText(cfg.feedUrls, {
      fetchImpl,
      timeoutMs: cfg.requestTimeoutMs,
      userAgent: cfg.userAgent
    }),
    hasIndexUrls
      ? fetchFirstOkText(cfg.articleCountUrls, {
        fetchImpl,
        timeoutMs: cfg.requestTimeoutMs,
        userAgent: cfg.userAgent
      })
      : Promise.resolve(null)
  ])

  const latestArticle = parseLatestArticle(feedXml)
  const articles = indexText !== null
    ? countArticlesFromIndex(indexText, cfg.articleUrlPattern)
    : countFeedEntries(feedXml)

  return { articles, latestArticle }
}

export async function collectMetrics (options = {}) {
  const cfg = options.config ?? defaultConfig
  const fetchImpl = options.fetchImpl ?? globalThis.fetch
  const token = options.token

  const [github, npm, stackoverflow, blog] = await Promise.all([
    collectGitHubMetrics(cfg, { fetchImpl, token }),
    collectNpmMetrics(cfg, { fetchImpl }),
    collectStackOverflowMetrics(cfg, { fetchImpl }),
    collectBlogMetrics(cfg, { fetchImpl })
  ])

  return {
    ...github,
    ...npm,
    ...stackoverflow,
    ...blog
  }
}
