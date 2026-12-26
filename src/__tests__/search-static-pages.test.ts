import {getStaticPaths, getStaticProps} from '@/pages/q/[[...all]]'
import {loadInstructor} from '@/lib/instructors'
import {
  createUrl,
  isCanonicalSearchBrowseState,
  parseUrl,
} from '@/lib/search-url-builder'
const {createUrlSet} = require('next-sitemap/dist/cjs/url/create-url-set')
const {transformSitemap} = require('next-sitemap/dist/cjs/config')
const sitemapConfig = require('../../next-sitemap')

jest.mock('instantsearch.css/themes/algolia-min.css', () => ({}))
jest.mock('ai', () => ({AbstractChat: class {}}), {virtual: true})
jest.mock('@/lib/logging', () => ({
  withStaticPropsLogging: (handler: unknown) => handler,
}))
jest.mock('@/server/with-header-banner-props', () => ({
  withHeaderBannerStaticProps: (_route: string, handler: unknown) => handler,
}))
jest.mock('@/lib/instructors', () => ({loadInstructor: jest.fn()}))
jest.mock('@/components/app/header', () => () => null)
jest.mock('@/components/app/footer', () => () => null)
jest.mock('@/components/app/main', () => () => null)
jest.mock('@/components/search', () => () => null)
jest.mock('@/utils/typesense', () => ({
  TYPESENSE_COLLECTION_NAME: 'content',
  typsenseAdapterConfig: {additionalSearchParameters: {}},
  typesenseInstantsearchAdapter: () => ({searchClient: {}}),
}))
jest.mock('@/data/hot-lesson-paths.json', () => ({canonicalLessons: []}))
jest.mock('@/data/hot-search-paths.json', () => ({
  paths: [
    '/q',
    '/q/react',
    '/q/resources-by-kent-c-dodds',
    '/q/resources-by-kentcdodds',
    '/q/resources-by-john-lindquist',
    '/q/react-resources-by-kent-c-dodds',
    '/q/resources-by-kent-c-dodds-and-john-lindquist',
    '/q/angular-and-react',
  ],
}))

const load = jest.mocked(loadInstructor)
const page = () =>
  getStaticProps({params: {all: ['resources-by-kent-c-dodds']}})

const sitemap = async (routes: string[] = []) => {
  const fields = await createUrlSet(
    {
      ...sitemapConfig,
      siteUrl: 'https://example.test',
      transform: transformSitemap,
    },
    {
      build: {pages: {}},
      preRender: {routes: Object.fromEntries(routes.map((r) => [r, {}]))},
    },
  )
  return fields.map(({loc}: {loc: string}) => new URL(loc).pathname)
}

beforeEach(() => {
  jest.spyOn(console, 'log').mockImplementation(() => {})
  jest.spyOn(console, 'error').mockImplementation(() => {})
})

afterEach(() => {
  jest.useRealTimers()
  jest.restoreAllMocks()
})

test('a build makes topic pages and leaves instructor pages to their first visit', async () => {
  expect(await getStaticPaths({})).toEqual({
    paths: [{params: {all: []}}, {params: {all: ['react']}}],
    fallback: 'blocking',
  })
})

test('the sitemap still lists the instructor pages the build skips', async () => {
  expect(await sitemap(['/q', '/q/react'])).toEqual([
    '/q',
    '/q/react',
    '/q/resources-by-kent-c-dodds',
    '/q/resources-by-john-lindquist',
  ])
})

test('the sitemap and the page agree on every real instructor path', async () => {
  const {paths} = jest.requireActual('@/data/hot-search-paths.json')
  const expected = paths
    .map((path: string) =>
      parseUrl({
        all: path
          .replace(/^\/q\/?/, '')
          .split('/')
          .filter(Boolean),
      }),
    )
    .filter(isCanonicalSearchBrowseState)
    .map((state: any) => createUrl(state))
    .filter((path: string) => path.includes('resources-by-'))
  jest.replaceProperty(require('@/data/hot-search-paths.json'), 'paths', paths)
  const listed = await sitemap()

  expect(listed.length).toBeGreaterThan(100)
  expect(listed.sort()).toEqual([...new Set(expected)].sort())
})

test('an instructor page keeps its normal lifetime', async () => {
  load.mockResolvedValueOnce({full_name: 'Kent C. Dodds'} as never)
  expect(await page()).toMatchObject({
    props: {initialInstructor: {full_name: 'Kent C. Dodds'}},
    revalidate: 300,
  })
})

test('a page whose instructor did not load is made again soon', async () => {
  load.mockRejectedValueOnce(new Error('Retry later'))
  expect(await page()).toMatchObject({
    props: {error: '', initialInstructor: null},
    revalidate: 60,
  })
})

test('a page stops waiting for an instructor after five seconds', async () => {
  jest.useFakeTimers()
  load.mockReturnValueOnce(new Promise(() => {}))
  const waiting = page()
  await jest.advanceTimersByTimeAsync(5000)
  expect(await waiting).toMatchObject({
    props: {error: '', initialInstructor: null},
    revalidate: 60,
  })
})
