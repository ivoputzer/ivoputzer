import { config as defaultConfig } from './config.js'

const USER_SUMMARY_QUERY = `
  query UserMetrics($login: String!, $reviewQuery: String!) {
    user(login: $login) {
      createdAt
      organizations(first: 100) {
        totalCount
        nodes {
          login
        }
      }
      contributionsCollection {
        contributionYears
        contributionCalendar {
          totalContributions
        }
      }
    }
    upstreamReviews: search(query: $reviewQuery, type: ISSUE) {
      issueCount
    }
  }
`

const UPSTREAM_PRS_QUERY = `
  query UpstreamPullRequests($prQuery: String!, $cursor: String) {
    search(query: $prQuery, type: ISSUE, first: 100, after: $cursor) {
      issueCount
      pageInfo {
        hasNextPage
        endCursor
      }
      nodes {
        ... on PullRequest {
          repository {
            nameWithOwner
          }
        }
      }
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
          nameWithOwner
          isFork
          isPrivate
          isArchived
          stargazerCount
          defaultBranchRef {
            name
          }
        }
      }
    }
  }
`

const BLOG_ENTRY_RE = /^- \[(.+?)\]\((https?:\/\/[^\s)]+\/blog\/\d{4}\/[^\s)]+)\)(?: \((\d{4}-\d{2}-\d{2})\))?/gm
const IGNORED_CI_CONCLUSIONS = new Set(['cancelled', 'skipped', 'neutral'])
const BULK_DOWNLOAD_CHUNK_SIZE = 100

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

export async function mapPool (items, concurrency, fn) {
  const results = new Array(items.length)
  let nextIndex = 0

  async function worker () {
    while (nextIndex < items.length) {
      const current = nextIndex++
      results[current] = await fn(items[current], current)
    }
  }

  const workerCount = Math.min(concurrency, items.length)
  await Promise.all(Array.from({ length: workerCount }, () => worker()))
  return results
}

export function encodePackageName (name) {
  return encodeURIComponent(name).replace(/^%40/, '@')
}

export function extractPackageScope (name) {
  if (!name.startsWith('@')) {
    return null
  }
  const slashIndex = name.indexOf('/')
  return slashIndex > 1 ? name.slice(1, slashIndex) : null
}

export function resolveDependencyName (name, spec) {
  if (typeof spec === 'string' && spec.startsWith('npm:')) {
    const aliased = spec.slice(4)
    const atIndex = aliased.indexOf('@', aliased.startsWith('@') ? 1 : 0)
    return atIndex === -1 ? aliased : aliased.slice(0, atIndex)
  }
  return name
}

export function computeMedian (values) {
  if (values.length === 0) {
    return 0
  }
  const sorted = [...values].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  if (sorted.length % 2 === 1) {
    return sorted[mid]
  }
  return Math.round((sorted[mid - 1] + sorted[mid]) / 2)
}

function extractDependencyNames (manifest) {
  if (!manifest?.dependencies) {
    return []
  }
  return Object.entries(manifest.dependencies).map(([name, spec]) =>
    resolveDependencyName(name, spec)
  )
}

function buildYearlyContributionsQuery (years) {
  const fields = years
    .map((year) =>
      `y${year}: contributionsCollection(from: "${year}-01-01T00:00:00Z", to: "${year}-12-31T23:59:59Z") { contributionCalendar { totalContributions } }`
    )
    .join('\n      ')

  return `
    query YearlyContributions($login: String!) {
      user(login: $login) {
        ${fields}
      }
    }
  `
}

export function parseBlogMetrics (markdown) {
  const matches = [...markdown.matchAll(BLOG_ENTRY_RE)]
  if (matches.length === 0) {
    return { articles: 0, latestArticle: null }
  }

  const [, title, url, publishedAt = null] = matches[0]
  return {
    articles: matches.length,
    latestArticle: { title, url, publishedAt }
  }
}

async function request (url, {
  fetchImpl,
  timeoutMs,
  userAgent,
  method = 'GET',
  headers = {},
  body,
  allowStatuses = [],
  maxRetries = 2,
  retryBaseDelayMs = defaultConfig.retryBaseDelayMs
}) {
  for (let attempt = 0; ; attempt++) {
    const response = await fetchImpl(url, {
      method,
      headers: {
        'User-Agent': userAgent,
        ...headers
      },
      body,
      signal: AbortSignal.timeout(timeoutMs)
    })

    if (response.status === 429 && attempt < maxRetries) {
      const retryAfterSec = Number(response.headers.get('retry-after'))
      const delayMs = retryAfterSec > 0
        ? retryAfterSec * 1_000
        : retryBaseDelayMs * (2 ** attempt)
      await sleep(delayMs)
      continue
    }

    if (!response.ok && !allowStatuses.includes(response.status)) {
      throw new Error(`HTTP ${response.status} ${response.statusText} for ${url}`)
    }

    return response
  }
}

export async function collectGitHubMetrics (cfg = defaultConfig, {
  fetchImpl = globalThis.fetch,
  token = process.env.GH_STATS_TOKEN || process.env.GITHUB_TOKEN,
  now = new Date()
} = {}) {
  if (!token) {
    throw new Error('Missing GitHub token: set GH_STATS_TOKEN or GITHUB_TOKEN')
  }

  const retryBaseDelayMs = cfg.retryBaseDelayMs ?? defaultConfig.retryBaseDelayMs
  const scopeExclusions = [`-user:${cfg.username}`, ...cfg.orgs.map((org) => `-org:${org}`)]
  const prQuery = [`author:${cfg.username}`, 'is:pr', 'is:merged', ...scopeExclusions].join(' ')
  const reviewQuery = ['is:pr', `reviewed-by:${cfg.username}`, ...scopeExclusions].join(' ')

  async function graphql (query, variables) {
    const response = await request(cfg.endpoints.githubGraphql, {
      fetchImpl,
      timeoutMs: cfg.requestTimeoutMs,
      userAgent: cfg.userAgent,
      retryBaseDelayMs,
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

  async function collectUserSummary () {
    const summaryData = await graphql(USER_SUMMARY_QUERY, { login: cfg.username, reviewQuery })
    if (!summaryData?.user) {
      throw new Error(`GitHub user not found: ${cfg.username}`)
    }

    const currentYear = now.getUTCFullYear()
    const createdYear = summaryData.user.createdAt
      ? new Date(summaryData.user.createdAt).getUTCFullYear()
      : currentYear
    const startYear = Math.min(cfg.careerStartYear ?? createdYear, createdYear)
    const yearsShipping = Math.max(0, currentYear - startYear)

    const orgLogins = new Set(cfg.orgs.map((org) => org.toLowerCase()))
    for (const orgNode of summaryData.user.organizations?.nodes ?? []) {
      if (orgNode?.login) {
        orgLogins.add(orgNode.login.toLowerCase())
      }
    }
    const githubOrgs = Math.max(summaryData.user.organizations?.totalCount ?? 0, orgLogins.size)

    const collection = summaryData.user.contributionsCollection
    const contributions = collection.contributionCalendar.totalContributions
    const upstreamReviews = summaryData.upstreamReviews.issueCount
    const years = (collection.contributionYears ?? []).filter((year) => Number.isInteger(year))

    if (years.length === 0) {
      return {
        yearsShipping,
        githubOrgs,
        contributions,
        totalContributions: contributions,
        upstreamReviews
      }
    }

    const yearlyData = await graphql(buildYearlyContributionsQuery(years), { login: cfg.username })
    const totalContributions = years.reduce(
      (sum, year) => sum + (yearlyData?.user?.[`y${year}`]?.contributionCalendar?.totalContributions ?? 0),
      0
    )

    return {
      yearsShipping,
      githubOrgs,
      contributions,
      totalContributions,
      upstreamReviews
    }
  }

  async function collectUpstreamPrsAndRepos () {
    const repos = new Set()
    let upstreamPrs = 0
    let cursor = null
    let hasNextPage = true
    let isFirstPage = true

    while (hasNextPage) {
      const data = await graphql(UPSTREAM_PRS_QUERY, { prQuery, cursor })
      const search = data.search
      if (isFirstPage) {
        upstreamPrs = search.issueCount
        isFirstPage = false
      }

      for (const node of search.nodes ?? []) {
        if (node?.repository?.nameWithOwner) {
          repos.add(node.repository.nameWithOwner)
        }
      }

      hasNextPage = Boolean(search.pageInfo?.hasNextPage && search.pageInfo?.endCursor)
      cursor = search.pageInfo?.endCursor ?? null
    }

    return { upstreamPrs, upstreamRepos: repos.size }
  }

  async function collectOwnerRepos (owner) {
    let stars = 0
    const ciRepos = []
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
          if (!repo.isArchived && repo.nameWithOwner && repo.defaultBranchRef?.name) {
            ciRepos.push({
              nameWithOwner: repo.nameWithOwner,
              branch: repo.defaultBranchRef.name
            })
          }
        }
      }

      hasNextPage = Boolean(pageInfo?.hasNextPage && pageInfo?.endCursor)
      cursor = pageInfo?.endCursor ?? null
    }

    return { stars, ciRepos }
  }

  async function collectCiMetrics (ciRepos) {
    const windowDays = cfg.ciWindowDays ?? 30
    const sinceDate = new Date(now.getTime() - windowDays * 86_400_000).toISOString().slice(0, 10)

    const runLists = await mapPool(ciRepos, 8, async ({ nameWithOwner, branch }) => {
      const url = `${cfg.endpoints.githubApi}/repos/${nameWithOwner}/actions/runs?branch=${encodeURIComponent(branch)}&status=completed&created=%3E%3D${sinceDate}&per_page=100`
      const res = await request(url, {
        fetchImpl,
        timeoutMs: cfg.requestTimeoutMs,
        userAgent: cfg.userAgent,
        retryBaseDelayMs,
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/vnd.github+json'
        },
        allowStatuses: [403, 404]
      })

      if (res.status === 403 || res.status === 404) {
        return []
      }

      const data = await res.json()
      return data.workflow_runs ?? []
    })

    let verdictRuns = 0
    let greenRuns = 0
    const durations = []

    for (const runs of runLists) {
      for (const run of runs) {
        if (!run.conclusion || IGNORED_CI_CONCLUSIONS.has(run.conclusion)) {
          continue
        }

        verdictRuns += 1
        if (run.conclusion === 'success') {
          greenRuns += 1
        }

        const startedMs = Date.parse(run.run_started_at ?? run.created_at)
        const updatedMs = Date.parse(run.updated_at)
        if (Number.isFinite(startedMs) && Number.isFinite(updatedMs) && updatedMs >= startedMs) {
          durations.push(Math.round((updatedMs - startedMs) / 1_000))
        }
      }
    }

    const ciGreenRate = verdictRuns === 0
      ? 0
      : Math.round((greenRuns / verdictRuns) * 1_000) / 10
    const medianCiSeconds = computeMedian(durations)

    return { ciGreenRate, medianCiSeconds }
  }

  const owners = [...new Set([cfg.username, ...cfg.orgs])]
  const [userStats, upstreamStats, ...ownerResults] = await Promise.all([
    collectUserSummary(),
    collectUpstreamPrsAndRepos(),
    ...owners.map((owner) => collectOwnerRepos(owner))
  ])

  const stars = ownerResults.reduce((sum, item) => sum + item.stars, 0)
  const ciRepos = ownerResults.flatMap((item) => item.ciRepos)
  const ciStats = await collectCiMetrics(ciRepos)

  return {
    ...userStats,
    ...upstreamStats,
    stars,
    ...ciStats
  }
}

export async function collectNpmMetrics (cfg = defaultConfig, {
  fetchImpl = globalThis.fetch
} = {}) {
  const retryBaseDelayMs = cfg.retryBaseDelayMs ?? defaultConfig.retryBaseDelayMs
  const size = 250
  const searchedNames = []
  let from = 0
  let searchTotal = 0

  while (true) {
    const query = `text=maintainer:${encodeURIComponent(cfg.username)}&size=${size}${from > 0 ? `&from=${from}` : ''}`
    const searchUrl = `${cfg.endpoints.npmSearch}?${query}`
    const searchRes = await request(searchUrl, {
      fetchImpl,
      timeoutMs: cfg.requestTimeoutMs,
      userAgent: cfg.userAgent,
      retryBaseDelayMs,
      headers: { Accept: 'application/json' }
    })
    const searchData = await searchRes.json()
    const objects = searchData.objects ?? []

    for (const entry of objects) {
      searchedNames.push(entry.package.name)
    }

    searchTotal = searchData.total ?? Math.max(searchTotal, searchedNames.length)

    if (searchedNames.length >= searchTotal || objects.length < size) {
      break
    }

    from += objects.length
  }

  const lowerUsername = cfg.username.toLowerCase()
  const candidateOrgs = new Set(
    [...(cfg.npmOrgs ?? []), ...cfg.orgs].map((org) => org.toLowerCase())
  )
  for (const pkgName of searchedNames) {
    const scope = extractPackageScope(pkgName)
    if (scope && scope.toLowerCase() !== lowerUsername) {
      candidateOrgs.add(scope.toLowerCase())
    }
  }

  const orgResults = await mapPool([...candidateOrgs], 8, async (org) => {
    const res = await request(`${cfg.endpoints.npmOrgPackages}/${encodeURIComponent(org)}/package`, {
      fetchImpl,
      timeoutMs: cfg.requestTimeoutMs,
      userAgent: cfg.userAgent,
      retryBaseDelayMs,
      headers: { Accept: 'application/json' },
      allowStatuses: [404]
    })
    if (res.status === 404) {
      return null
    }
    const pkgMap = await res.json()
    return Object.keys(pkgMap)
  })

  const verifiedOrgs = orgResults.filter((pkgs) => pkgs !== null)
  const npmOrgs = verifiedOrgs.length
  const packageSet = new Set(searchedNames)
  for (const orgPkgNames of verifiedOrgs) {
    for (const pkgName of orgPkgNames) {
      packageSet.add(pkgName)
    }
  }

  const packageNames = [...packageSet]
  const total = Math.max(searchTotal, packageNames.length)
  const ignoreSet = new Set(cfg.runtimeDepsIgnoreList)
  const inspectedNames = packageNames.filter((pkgName) => !ignoreSet.has(pkgName))

  async function fetchSingleDownload (baseUrl, pkgName) {
    const encoded = encodePackageName(pkgName)
    const res = await request(`${baseUrl}/${encoded}`, {
      fetchImpl,
      timeoutMs: cfg.requestTimeoutMs,
      userAgent: cfg.userAgent,
      retryBaseDelayMs,
      headers: { Accept: 'application/json' },
      allowStatuses: [404]
    })
    if (res.status === 404) {
      return 0
    }
    const data = await res.json()
    return data.downloads ?? 0
  }

  function buildDownloadTasks (baseUrl, names) {
    const scoped = []
    const unscoped = []
    for (const pkgName of names) {
      if (pkgName.startsWith('@')) {
        scoped.push(pkgName)
      } else {
        unscoped.push(pkgName)
      }
    }

    const tasks = scoped.map((pkgName) => () => fetchSingleDownload(baseUrl, pkgName))

    for (let i = 0; i < unscoped.length; i += BULK_DOWNLOAD_CHUNK_SIZE) {
      const chunk = unscoped.slice(i, i + BULK_DOWNLOAD_CHUNK_SIZE)
      if (chunk.length === 1) {
        tasks.push(() => fetchSingleDownload(baseUrl, chunk[0]))
      } else {
        const joined = chunk.map((pkgName) => encodeURIComponent(pkgName)).join(',')
        tasks.push(async () => {
          const res = await request(`${baseUrl}/${joined}`, {
            fetchImpl,
            timeoutMs: cfg.requestTimeoutMs,
            userAgent: cfg.userAgent,
            retryBaseDelayMs,
            headers: { Accept: 'application/json' },
            allowStatuses: [404]
          })
          if (res.status === 404) {
            return 0
          }
          const data = await res.json()
          let sum = 0
          for (const entry of Object.values(data)) {
            sum += entry?.downloads ?? 0
          }
          return sum
        })
      }
    }

    return tasks
  }

  async function fetchTotalDownloads (baseUrl, names) {
    const tasks = buildDownloadTasks(baseUrl, names)
    const counts = await mapPool(tasks, 4, (task) => task())
    return counts.reduce((sum, count) => sum + count, 0)
  }

  const [npmDownloads, npmWeeklyDownloads, manifests] = await Promise.all([
    fetchTotalDownloads(cfg.endpoints.npmDownloads, packageNames),
    fetchTotalDownloads(cfg.endpoints.npmWeeklyDownloads, packageNames),
    mapPool(inspectedNames, 16, async (pkgName) => {
      const encoded = encodePackageName(pkgName)
      const res = await request(`${cfg.endpoints.npmRegistry}/${encoded}/latest`, {
        fetchImpl,
        timeoutMs: cfg.requestTimeoutMs,
        userAgent: cfg.userAgent,
        retryBaseDelayMs,
        headers: { Accept: 'application/json' }
      })
      return res.json()
    })
  ])

  const knownDeps = new Map()
  const directDeps = new Set()

  let activePackages = 0
  let runtimeDeps = 0
  let zeroDepPackages = 0
  let installSize = 0
  let esmPackages = 0
  let npmProvenance = 0

  for (const manifest of manifests) {
    if (manifest.deprecated) {
      continue
    }

    activePackages += 1
    const deps = extractDependencyNames(manifest)
    if (manifest.name) {
      knownDeps.set(manifest.name, deps)
    }

    runtimeDeps += deps.length
    if (deps.length === 0) {
      zeroDepPackages += 1
    }
    for (const dep of deps) {
      directDeps.add(dep)
    }

    installSize += manifest.dist?.unpackedSize ?? 0
    if (manifest.type === 'module' || manifest.exports) {
      esmPackages += 1
    }
    if (manifest.dist?.attestations) {
      npmProvenance += 1
    }
  }

  const visited = new Set(directDeps)
  const transitiveSet = new Set()
  let frontier = [...directDeps]

  while (frontier.length > 0) {
    const levelSubDeps = await mapPool(frontier, 16, async (depName) => {
      if (knownDeps.has(depName)) {
        return knownDeps.get(depName)
      }
      const encoded = encodePackageName(depName)
      const res = await request(`${cfg.endpoints.npmRegistry}/${encoded}/latest`, {
        fetchImpl,
        timeoutMs: cfg.requestTimeoutMs,
        userAgent: cfg.userAgent,
        retryBaseDelayMs,
        headers: { Accept: 'application/json' },
        allowStatuses: [404]
      })
      if (res.status === 404) {
        return []
      }
      return extractDependencyNames(await res.json())
    })

    const nextFrontier = []
    for (const subDeps of levelSubDeps) {
      for (const child of subDeps) {
        transitiveSet.add(child)
        if (!visited.has(child)) {
          visited.add(child)
          nextFrontier.push(child)
        }
      }
    }
    frontier = nextFrontier
  }

  return {
    npmOrgs,
    npmPackages: total,
    activePackages,
    npmWeeklyDownloads,
    npmDownloads,
    installSize,
    zeroDepPackages,
    runtimeDeps,
    transitiveDeps: transitiveSet.size,
    esmPackages,
    npmProvenance
  }
}

export async function collectStackOverflowMetrics (cfg = defaultConfig, {
  fetchImpl = globalThis.fetch
} = {}) {
  const retryBaseDelayMs = cfg.retryBaseDelayMs ?? defaultConfig.retryBaseDelayMs
  const encodedUser = encodeURIComponent(cfg.username)
  const primaryUrl = `${cfg.endpoints.stackOverflowUsers}/${encodedUser}?site=stackoverflow`
  let response = await request(primaryUrl, {
    fetchImpl,
    timeoutMs: cfg.requestTimeoutMs,
    userAgent: cfg.userAgent,
    retryBaseDelayMs,
    headers: { Accept: 'application/json' },
    allowStatuses: [400]
  })

  if (response.status === 400) {
    const fallbackUrl = `${cfg.endpoints.stackOverflowUsers}?inname=${encodedUser}&site=stackoverflow`
    response = await request(fallbackUrl, {
      fetchImpl,
      timeoutMs: cfg.requestTimeoutMs,
      userAgent: cfg.userAgent,
      retryBaseDelayMs,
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

export async function collectBlogMetrics (cfg = defaultConfig, {
  fetchImpl = globalThis.fetch
} = {}) {
  const response = await request(cfg.endpoints.llmsTxt, {
    fetchImpl,
    timeoutMs: cfg.requestTimeoutMs,
    userAgent: cfg.userAgent,
    retryBaseDelayMs: cfg.retryBaseDelayMs ?? defaultConfig.retryBaseDelayMs
  })

  return parseBlogMetrics(await response.text())
}

export async function collectMetrics (options = {}) {
  const cfg = options.config ?? defaultConfig
  const fetchImpl = options.fetchImpl ?? globalThis.fetch
  const token = options.token
  const now = options.now ?? new Date()

  const [github, npm, stackoverflow, blog] = await Promise.all([
    collectGitHubMetrics(cfg, { fetchImpl, token, now }),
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
