export const config = Object.freeze({
  username: 'ivoputzer',
  orgs: Object.freeze(['codin-gg']),
  feedUrls: Object.freeze([
    'https://ivoputzer.github.io/feed.xml',
    'https://ivoputzer.github.io/rss.xml'
  ]),
  articleCountUrls: Object.freeze([
    'https://ivoputzer.github.io/sitemap.xml',
    'https://ivoputzer.github.io/llms.txt'
  ]),
  articleUrlPattern: /\/blog\/\d{4}\//,
  runtimeDepsIgnoreList: Object.freeze([]),
  requestTimeoutMs: 15_000,
  userAgent: 'ivoputzer-metrics-collector/1.0 (+https://github.com/ivoputzer/ivoputzer)',
  endpoints: Object.freeze({
    githubGraphql: 'https://api.github.com/graphql',
    npmSearch: 'https://registry.npmjs.org/-/v1/search',
    npmRegistry: 'https://registry.npmjs.org',
    npmDownloads: 'https://api.npmjs.org/downloads/point/last-year',
    stackOverflowUsers: 'https://api.stackexchange.com/2.3/users'
  }),
  shields: Object.freeze({
    schemaVersion: 1,
    style: 'flat-square',
    labelColor: '24292f',
    badges: Object.freeze({
      contributions: Object.freeze({
        file: 'contributions.json',
        label: 'contributions (1y)',
        namedLogo: 'git',
        color: '2ea44f'
      }),
      upstreamPrs: Object.freeze({
        file: 'upstream-prs.json',
        label: 'upstream PRs',
        namedLogo: 'github',
        color: '8957e5'
      }),
      stars: Object.freeze({
        file: 'stars.json',
        label: 'stars',
        namedLogo: 'github',
        color: 'e3b341'
      }),
      npmPackages: Object.freeze({
        file: 'npm-packages.json',
        label: 'npm packages',
        namedLogo: 'npm',
        color: 'cb3837'
      }),
      npmDownloads: Object.freeze({
        file: 'npm-downloads.json',
        label: 'downloads',
        namedLogo: 'npm',
        color: 'cb3837'
      }),
      runtimeDeps: Object.freeze({
        file: 'runtime-deps.json',
        label: 'runtime deps',
        namedLogo: 'nodedotjs',
        color: '339933'
      }),
      stackoverflow: Object.freeze({
        file: 'stackoverflow.json',
        label: 'stackoverflow',
        namedLogo: 'stackoverflow',
        color: 'f48024'
      }),
      articles: Object.freeze({
        file: 'articles.json',
        label: 'articles',
        namedLogo: 'rss',
        color: 'f26522'
      })
    })
  })
})
