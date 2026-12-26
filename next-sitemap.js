require('dotenv-flow').config()
const hotSearchPaths = require('./src/data/hot-search-paths.json')
const hotLessonPaths = require('./src/data/hot-lesson-paths.json')
const aliases = new Map(
  Object.entries(require('./src/data/instructor-slug-aliases.json')),
)

// The build leaves these pages to their first visit (src/pages/q/[[...all]].tsx),
// and next-sitemap only finds pages the build made. A path with two instructors
// or a topic redirects, so it isn't listed.
const instructorPaths = () => {
  const slugs = hotSearchPaths.paths
    .map((path) => /^\/q\/resources-by-([^/]+)$/.exec(path)?.[1])
    .filter((slug) => slug && !slug.includes('-and-'))
    .map((slug) => aliases.get(slug) ?? slug)
  return [...new Set(slugs)].map((slug) => `/q/resources-by-${slug}`)
}

// The build makes only the first of these (src/lib/hot-lesson-paths.ts).
const lessonPaths = () => hotLessonPaths.canonicalLessons.map(({path}) => path)

module.exports = {
  siteUrl: process.env.NEXT_PUBLIC_DEPLOYMENT_URL,
  changefreq: 'daily',
  priority: 0.7,
  sitemapSize: 5000,
  generateRobotsTxt: true,
  additionalPaths: (config) =>
    Promise.all(
      [...instructorPaths(), ...lessonPaths()].map((path) =>
        config.transform(config, path),
      ),
    ),
  exclude: [
    '/purchase/*',
    '/discord/*',
    '/discord',
    '/_next',
    '/purchase',
    '/404',
    '/ask',
    '/blank',
    '/confirm/membership',
    '/login',
    '/logout',
    '/redirect',
    '/sale',
    '/invoices',
    '/tips',
    '/tips/*',
    '/tipz',
  ],
  robotsTxtOptions: {
    policies: [
      {
        userAgent: 'Twitterbot',
        disallow: '',
      },
      {
        userAgent: 'ClaudeBot',
        disallow: ['/q', '/api/'],
      },
      {
        userAgent: 'GPTBot',
        disallow: ['/q', '/api/'],
      },
      {
        userAgent: '*',
        allow: ['/'],
        disallow: [
          '/api/',
          '/discord',
          '/purchase',
          '/404',
          '/ask',
          '/blank',
          '/confirm',
          '/login',
          '/logout',
          '/redirect',
          '/sale',
          '/invoices',
          '/tips',
          '/tipz',
        ],
      },
    ],
    additionalSitemaps: [
      'https://egghead-sitemaps.s3.amazonaws.com/sitemaps/sitemap.xml.gz',
      'https://egghead.io/tags-sitemap-0.xml',
    ],
  },
}
