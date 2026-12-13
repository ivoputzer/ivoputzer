export const config = {
  username: 'ivoputzer',
  orgs: ['codin-gg'],
  runtimeDepsIgnoreList: [],
  requestTimeoutMs: 15_000,
  userAgent: 'ivoputzer-metrics-collector/1.0 (+https://github.com/ivoputzer/ivoputzer)',
  endpoints: {
    githubGraphql: 'https://api.github.com/graphql',
    npmSearch: 'https://registry.npmjs.org/-/v1/search',
    npmRegistry: 'https://registry.npmjs.org',
    npmDownloads: 'https://api.npmjs.org/downloads/point/last-year',
    stackOverflowUsers: 'https://api.stackexchange.com/2.3/users',
    llmsTxt: 'https://ivoputzer.github.io/llms.txt'
  },
  shields: {
    schemaVersion: 1,
    style: 'flat-square',
    labelColor: '24292f',
    badges: {
      contributions: {
        file: 'contributions.json',
        label: 'contributions (1y)',
        namedLogo: 'git',
        color: '2ea44f'
      },
      totalContributions: {
        file: 'total-contributions.json',
        label: 'contributions (total)',
        namedLogo: 'git',
        color: '2ea44f'
      },
      upstreamPrs: {
        file: 'upstream-prs.json',
        label: 'upstream PRs',
        namedLogo: 'github',
        color: '8957e5'
      },
      stars: {
        file: 'stars.json',
        label: 'stars',
        namedLogo: 'github',
        color: 'e3b341'
      },
      npmPackages: {
        file: 'npm-packages.json',
        label: 'npm packages',
        namedLogo: 'npm',
        color: 'cb3837'
      },
      npmDownloads: {
        file: 'npm-downloads.json',
        label: 'downloads',
        namedLogo: 'npm',
        color: 'cb3837'
      },
      installSize: {
        file: 'install-size.json',
        label: 'install size',
        namedLogo: 'npm',
        color: 'cb3837',
        format: 'bytes'
      },
      zeroDepPackages: {
        file: 'zero-dep-packages.json',
        label: 'zero-dep pkgs',
        namedLogo: 'nodedotjs',
        color: '339933',
        format: 'ratio'
      },
      runtimeDeps: {
        file: 'runtime-deps.json',
        label: 'runtime deps',
        namedLogo: 'nodedotjs',
        color: '339933'
      },
      transitiveDeps: {
        file: 'transitive-deps.json',
        label: 'transitive deps',
        namedLogo: 'nodedotjs',
        color: '339933'
      },
      esmPackages: {
        file: 'esm-packages.json',
        label: 'esm packages',
        namedLogo: 'javascript',
        color: 'f7df1e',
        format: 'ratio'
      },
      npmProvenance: {
        file: 'npm-provenance.json',
        label: 'npm provenance',
        namedLogo: 'npm',
        color: '2ea44f',
        format: 'ratio'
      },
      stackoverflow: {
        file: 'stackoverflow.json',
        label: 'stackoverflow',
        namedLogo: 'stackoverflow',
        color: 'f48024'
      },
      articles: {
        file: 'articles.json',
        label: 'articles',
        namedLogo: 'rss',
        color: 'f26522'
      }
    }
  }
}
