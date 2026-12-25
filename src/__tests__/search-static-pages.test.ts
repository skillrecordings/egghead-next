import {getStaticPaths, getStaticProps} from '@/pages/q/[[...all]]'
import {HOT_SEARCH_PATHS} from '@/lib/hot-search-paths'
import {loadInstructor} from '@/lib/instructors'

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

const load = jest.mocked(loadInstructor)
const page = () =>
  getStaticProps({params: {all: ['resources-by-kent-c-dodds']}})

beforeEach(() => {
  jest.spyOn(console, 'log').mockImplementation(() => {})
  jest.spyOn(console, 'error').mockImplementation(() => {})
})

afterEach(() => {
  jest.restoreAllMocks()
})

test('a build leaves instructor pages to their first visit', async () => {
  const {paths, fallback} = await getStaticPaths({})
  const built = paths.map((path) =>
    typeof path === 'string' ? path : [path.params.all].flat().join('/'),
  )

  expect(HOT_SEARCH_PATHS.some((path) => /resources-by-/.test(path))).toBe(true)
  expect(built.filter((path) => /resources-by-/.test(path))).toEqual([])
  expect(built).toContain('react')
  expect(fallback).toBe('blocking')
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
