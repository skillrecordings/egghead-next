/** @jest-environment jsdom */
import * as React from 'react'
import {act, render, screen} from '@testing-library/react'
import Unsubscribed from '@/pages/unsubscribed'
import {CioProvider} from '@/hooks/use-cio'
import {ONE_TIME_ADDRESS_SCRIPT} from '@/utils/one-time-address'

const mockPost = jest.fn()
// Nobody is signed in, and there's no cookie.
let mockSubscriber: unknown = ''
let mockViewer: unknown
jest.mock('axios', () => {
  const axios = {
    create: () => ({}),
    get: async () => ({data: mockSubscriber}),
    post: (...args: unknown[]) => mockPost(...args),
  }
  return {__esModule: true, default: axios, ...axios}
})
const mockAddress = () => window.location.pathname + window.location.search
jest.mock('next/router', () => ({useRouter: () => ({asPath: mockAddress()})}))
jest.mock('@/context/viewer-context', () => ({
  useViewer: () => ({viewer: mockViewer, loading: false}),
}))
jest.mock('@/lib/logging', () => ({withSSRLogging: (run: unknown) => run}))
jest.mock('@/utils/honeycomb-tracer', () => () => ({}))
jest.mock('@/utils/tracing-js/dist/src/index', () => ({
  setupHttpTracing: jest.fn(),
}))

// Not everybody who gets our mails has an id to put in the link.
test.each(['all', 'genai'])(
  'a link without an id says that it did not work: %s',
  async (from) => {
    window.history.replaceState(null, '', `/unsubscribed?from=${from}&cio_id=`)
    await act(async () => {
      render(
        <CioProvider>
          <Unsubscribed from={from} />
        </CioProvider>,
      )
    })
    expect(screen.getByRole('heading').textContent).toBe(
      "We couldn't unsubscribe you here.",
    )
    expect(
      screen.getAllByRole('link', {name: 'support@egghead.io'}).length,
    ).toBeGreaterThan(0)
    expect(mockPost).not.toHaveBeenCalled()
  },
)

// The address stays the same after that, but nobody remembers whose it was.
describe.each([
  ['somebody in the cookie', {id: 'someone-id'}, undefined, 0],
  [
    'somebody signed in',
    {id: 'someone-id', email: 'someone@example.com'},
    {contact_id: 'someone-id'},
    1,
  ],
])('%s', (_, subscriber, viewer, buttons) => {
  const load = (address: string) => {
    window.history.replaceState(null, '', address)
    window.eval(ONE_TIME_ADDRESS_SCRIPT)
    return window.location.pathname + window.location.search
  }
  // Without the ones that only say who's there.
  const written = () =>
    mockPost.mock.calls.filter(([, attributes]) => attributes)

  beforeEach(() => {
    window.sessionStorage.clear()
    mockPost.mockReset().mockResolvedValue({data: {id: 'someone-id'}})
    mockSubscriber = subscriber
    mockViewer = viewer
  })
  afterEach(() => jest.restoreAllMocks())

  // The provider is above every page, and starts once.
  const App = ({page}: {page: boolean}) => (
    <CioProvider>{page && <Unsubscribed from="genai" />}</CioProvider>
  )
  const show = (page: boolean) =>
    act(async () => app.rerender(<App page={page} />))
  let app: ReturnType<typeof render>

  test.each([
    ['', []],
    ['other', [['/api/cio/identify/other', {unsubscribed_from_genai: true}]]],
  ])('going back after a reload of another page: %p', async (id, writes) => {
    const address = load(`/unsubscribed?from=genai&cio_id=${id}`)
    await act(async () => {
      app = render(<App page />)
    })
    const first = written()
    expect(first.some(([url]) => id && url.endsWith(id))).toBe(Boolean(id))
    app.unmount()
    delete window.__unsubscribeLink

    load('/courses')
    await act(async () => {
      app = render(<App page={false} />)
    })
    mockPost.mockClear()
    window.history.replaceState(null, '', address)
    await show(true)
    const theirs = written().filter(([url]) => url.endsWith('/other'))
    expect(theirs).toEqual(writes)
    if (!id) {
      expect(first).toEqual([])
      expect(written()).toEqual([])
      expect(screen.getByRole('heading').textContent).toBe(
        "We couldn't unsubscribe you here.",
      )
    }
  })

  test.each([
    ['in another browser', 'cio_id=other', () => sessionStorage.clear()],
    ['in another browser, empty', 'cio_id=', () => sessionStorage.clear()],
    [
      'where nothing can be kept',
      'cio_id=',
      () =>
        jest.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
          throw new Error('denied')
        }),
    ],
    ['next to an email address', 'cio_id=&email=a%40example.com', () => {}],
  ])('is not who the link was for: %s', async (_, query, forget) => {
    const address = load(`/unsubscribed?from=genai&${query}`)
    delete window.__mailLinkId
    forget()
    load(address)
    await act(async () => {
      render(
        <CioProvider>
          <Unsubscribed from="genai" />
        </CioProvider>,
      )
    })
    expect(screen.getByRole('heading').textContent).toBe(
      "We couldn't unsubscribe you here.",
    )
    expect(screen.queryAllByRole('button')).toHaveLength(buttons)
    expect(written()).toEqual([])
  })
})
