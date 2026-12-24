/** @jest-environment jsdom */
import React from 'react'
import {act, fireEvent, render, screen, waitFor} from '@testing-library/react'
import router from 'next/router'
import SearchPage, {typesenseAdapter} from '@/pages/q/[[...all]]'
import {createUrl, parseUrl} from '@/lib/search-url-builder'

jest.mock('instantsearch.css/themes/algolia-min.css', () => ({}))
jest.mock('ai', () => ({AbstractChat: class {}}), {virtual: true})
jest.mock('next/router', () => ({
  events: new (require('events').EventEmitter)(),
  replace: jest.fn(),
}))
jest.mock('next-seo', () => ({NextSeo: () => null}))
jest.mock('@/lib/logging', () => ({withStaticPropsLogging: jest.fn()}))
jest.mock('@/server/with-header-banner-props', () => ({
  withHeaderBannerStaticProps: jest.fn(),
}))
jest.mock('@/lib/instructors', () => ({loadInstructor: async () => null}))
jest.mock('@/components/app/header', () => () => null)
jest.mock('@/components/app/footer', () => () => null)
jest.mock('@/components/app/main', () => () => null)
jest.mock('@/components/search/instructors/index', () => ({}))
jest.mock(
  '@/components/search/instructors/instructor-essential',
  () => () => null,
)
jest.mock('@/components/search/hits', () => () => null)
jest.mock('@/components/search/stats', () => () => null)
jest.mock('@/utils/analytics', () => ({
  events: {engagementSearchedWithQuery: jest.fn()},
}))
jest.mock('@/utils/breakpoints', () => () => ({sm: false}))
jest.mock('react-scroll', () => ({
  Element: () => null,
  scroller: {scrollTo: jest.fn()},
}))
jest.mock(
  'simplebar-react',
  () =>
    ({children}: React.PropsWithChildren) =>
      children,
)
jest.mock('@/utils/typesense', () => ({
  TYPESENSE_COLLECTION_NAME: 'content',
  typsenseAdapterConfig: {additionalSearchParameters: {preset: 'created_at'}},
  typesenseInstantsearchAdapter: () => ({
    updateConfiguration: jest.fn(),
    searchClient: {
      search: jest.fn(async (requests) => ({
        results: requests.map(({params}: {params: {query?: string}}) => ({
          query: params.query ?? '',
          hits: [],
          nbHits: 0,
          nbPages: 0,
          page: 0,
          hitsPerPage: 21,
          processingTimeMS: 1,
          facets: {},
        })),
      })),
    },
  }),
}))

const search = jest.mocked(typesenseAdapter.searchClient.search)
const last = () => {
  const requests = search.mock.calls.at(-1)?.[0]
  return Array.isArray(requests) ? requests[0].params : undefined
}
const open = (path: string) => {
  window.history.replaceState(null, '', path)
  const all = window.location.pathname.split('/').slice(2)
  render(
    <SearchPage
      initialSearchState={parseUrl(all.length ? {all} : {})}
      path={window.location.pathname}
    />,
  )
}
const navigate = (path: string, shallow = false) =>
  act(() => {
    router.events.emit('routeChangeStart', path, {shallow})
    window.history.replaceState(null, '', path)
    router.events.emit('routeChangeComplete', path, {shallow})
  })

beforeEach(() => {
  jest.clearAllMocks()
})

test.each([
  ['q=hooks', {query: 'hooks'}],
  ['type=podcast', {facetFilters: [['type:podcast']]}],
  ['type=unknown', {facetFilters: [['type:unknown']]}],
  ['tags=react', {facetFilters: [['_tags:react']]}],
  [
    'instructors=kent-c-dodds',
    {facetFilters: [['instructor_name:Kent C. Dodds']]},
  ],
  ['access_state=free', {facetFilters: [['access_state:free']]}],
  ['page=2', {page: 1}],
  ['page=abc', {page: 0}],
  ['q=' + 'x'.repeat(4096), {query: 'x'.repeat(4096)}],
] as const)('loads an individual parameter %#', async (query, expected) => {
  open('/q?' + query)
  await waitFor(() => expect(last()).toMatchObject(expected))
  expect(search.mock.calls.length).toBeLessThanOrEqual(2)
})

test('only dropdown presets reach the adapter and an unknown sort resets to default', async () => {
  open('/q?sortBy=popular')
  await waitFor(() =>
    expect(typesenseAdapter.updateConfiguration).toHaveBeenCalledWith(
      expect.objectContaining({
        additionalSearchParameters: expect.objectContaining({
          preset: 'popular',
        }),
      }),
    ),
  )
  navigate('/q?type=article&sortBy=content/sort/_eval(foo):desc')
  await waitFor(() => expect(last()?.facetFilters).toEqual([['type:article']]))
  expect(screen.getByRole('combobox')).toHaveProperty('value', 'created_at')
  expect(typesenseAdapter.updateConfiguration).toHaveBeenLastCalledWith(
    expect.objectContaining({
      additionalSearchParameters: expect.objectContaining({
        preset: 'created_at',
      }),
    }),
  )
})

test.each(['c#', 'c++', 'R&D', '100% css', '"exact match"', 'café', 'a=b'])(
  '%s survives sharing and returning through history',
  async (query) => {
    const href = createUrl({query})
    open(href)
    const box = screen.getByPlaceholderText('Search for Anything')
    await waitFor(() => expect(last()?.query).toBe(query))
    expect(box).toHaveProperty('value', query)
    navigate('/q?type=article')
    await waitFor(() =>
      expect(last()?.facetFilters).toEqual([['type:article']]),
    )
    navigate(href, true)
    await waitFor(() => expect(last()?.query).toBe(query))
    expect(box).toHaveProperty('value', query)
  },
)

test.each([
  ['"exact match"', '/q?q=%22exact%20match%22'],
  ['café', '/q?q=caf%c3%a9'],
])(
  'a shallow write for %s preserves a newer draft and focus',
  async (query, encoded) => {
    open('/q')
    await waitFor(() => expect(search).toHaveBeenCalled())
    const box = screen.getByPlaceholderText('Search for Anything')
    box.focus()
    jest.useFakeTimers()
    try {
      jest.mocked(router.replace).mockImplementationOnce(async (url) => {
        expect(
          new URL(String(url), window.location.href).searchParams.get('q'),
        ).toBe(query)
        navigate(encoded, true)
        return true
      })
      fireEvent.change(box, {target: {value: query}})
      act(() => {
        jest.advanceTimersByTime(650)
      })
      fireEvent.change(box, {target: {value: query + ' example'}})
      await act(async () => {
        jest.advanceTimersByTime(300)
      })
      expect(router.replace).toHaveBeenCalledTimes(1)
      expect(document.activeElement).toBe(box)
      expect(box).toHaveProperty('value', query + ' example')
      navigate('/q?type=article')
      expect(box).toHaveProperty('value', '')
      act(() => {
        jest.advanceTimersByTime(1500)
      })
      expect(router.replace).toHaveBeenCalledTimes(1)
    } finally {
      jest.useRealTimers()
    }
  },
)

test('a slow navigation cancels pending input and an error restores typing', async () => {
  open('/q')
  await waitFor(() => expect(search).toHaveBeenCalled())
  const box = screen.getByPlaceholderText('Search for Anything')
  const target = '/q?type=podcast'
  jest.useFakeTimers()
  try {
    jest.mocked(router.replace).mockResolvedValue(true)
    fireEvent.change(box, {target: {value: 'unfinished'}})
    act(() => {
      router.events.emit('routeChangeStart', target, {shallow: false})
      jest.advanceTimersByTime(1500)
    })
    expect(search).toHaveBeenCalledTimes(1)
    expect(router.replace).not.toHaveBeenCalled()
    act(() =>
      router.events.emit('routeChangeError', new Error('cancelled'), target, {
        shallow: false,
      }),
    )
    fireEvent.change(box, {target: {value: 'resumed'}})
    await act(async () => {
      jest.advanceTimersByTime(1100)
    })
    expect(router.replace).toHaveBeenCalledWith('/q?q=resumed', undefined, {
      shallow: true,
    })
    router.events.emit('routeChangeStart', target, {shallow: false})
    fireEvent.change(box, {target: {value: 'too late'}})
    act(() => {
      jest.advanceTimersByTime(1100)
    })
    navigate(target)
    expect(box).toHaveProperty('value', '')
    expect(router.replace).toHaveBeenCalledTimes(1)
  } finally {
    jest.useRealTimers()
  }
})

test('an active link clears a draft without repeating the search', async () => {
  open('/q?q=hooks&sortBy=popular')
  await waitFor(() => expect(last()?.query).toBe('hooks'))
  const count = search.mock.calls.length
  const box = screen.getByPlaceholderText('Search for Anything')
  fireEvent.change(box, {target: {value: 'unfinished'}})
  navigate('/q?sortBy=popular&q=hooks')
  expect(box).toHaveProperty('value', 'hooks')
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
  expect(search).toHaveBeenCalledTimes(count)
})

test('links without sort keep Rating; an explicit sort alone triggers a new search', async () => {
  open('/q')
  await waitFor(() => expect(search).toHaveBeenCalled())
  const menu = screen.getByRole('combobox')
  fireEvent.change(menu, {target: {value: 'rating'}})
  navigate('/q?type=article')
  await waitFor(() => expect(last()?.facetFilters).toEqual([['type:article']]))
  expect(menu).toHaveProperty('value', 'rating')
  const count = search.mock.calls.length
  navigate('/q?type=article&sortBy=created')
  await waitFor(() => expect(search).toHaveBeenCalledTimes(count + 1))
  expect(menu).toHaveProperty('value', 'created_at')
})

test('removes backticks from address facets but not the search text', async () => {
  open(
    '/q/re%60act?q=%60code%60&type=pod%60cast&access_state=fr%60ee&instructors=kent-c-dod%60ds&tags=re%60dux',
  )
  await waitFor(() => expect(last()?.query).toBe('`code`'))
  expect(last()?.facetFilters).toEqual(
    expect.arrayContaining([
      ['type:podcast'],
      ['access_state:free'],
      ['_tags:react', '_tags:redux'],
      ['instructor_name:Kent C. Dodds'],
    ]),
  )
})

test('hard load applies query, facets, page and preset to the mounted search', async () => {
  open(
    '/q?q=hooks&type=podcast&access_state=free&sortBy=popular&page=2&tags=react&instructors=kent-c-dodds',
  )
  await waitFor(() => expect(last()?.query).toBe('hooks'))
  expect(screen.getByPlaceholderText('Search for Anything')).toHaveProperty(
    'value',
    'hooks',
  )
  expect(last()?.page).toBe(1)
  expect(last()?.facetFilters).toEqual(
    expect.arrayContaining([
      ['type:podcast'],
      ['access_state:free'],
      ['_tags:react'],
      ['instructor_name:Kent C. Dodds'],
    ]),
  )
  expect(screen.getByRole('combobox')).toHaveProperty('value', 'popular')
  expect(search.mock.calls.length).toBeLessThanOrEqual(2)
  expect(router.replace).not.toHaveBeenCalled()
})

test('Articles replaces React, including when history returns to a shallow entry', async () => {
  open('/q/react')
  await waitFor(() => expect(last()?.facetFilters).toEqual([['_tags:react']]))
  expect(search).toHaveBeenCalledTimes(1)
  navigate('/q?type=article')
  await waitFor(() => expect(last()?.facetFilters).toEqual([['type:article']]))
  navigate('/q/react', true)
  await waitFor(() => expect(last()?.facetFilters).toEqual([['_tags:react']]))
  navigate('/q?type=article')
  await waitFor(() => expect(last()?.facetFilters).toEqual([['type:article']]))
  expect(search).toHaveBeenCalledTimes(4)
  expect(router.replace).not.toHaveBeenCalled()
})
