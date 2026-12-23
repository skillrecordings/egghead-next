/** @jest-environment jsdom */
import * as React from 'react'
import {act, render, screen, waitFor} from '@testing-library/react'
import Confirmed from '@/pages/confirmed'
import Unsubscribed, {getServerSideProps} from '@/pages/unsubscribed'

const mockIdentify = jest.fn()
let mockSubscriber: {id: string; attributes?: any} | undefined
let mockLoading = true
jest.mock('@/hooks/use-cio', () => ({
  __esModule: true,
  default: () => ({
    subscriber: mockSubscriber,
    loadingSubscriber: mockLoading,
    cioIdentify: mockIdentify,
  }),
}))
jest.mock('@/lib/logging', () => ({withSSRLogging: (fn: unknown) => fn}))
jest.mock('@/utils/honeycomb-tracer', () => () => ({}))
jest.mock('@/utils/tracing-js/dist/src/index', () => ({
  setupHttpTracing: jest.fn(),
}))

const open = async (query: Record<string, string | string[]>) => {
  const {props} = (await getServerSideProps({query} as any)) as any
  const page = render(<Unsubscribed {...props} />)
  return {
    // The signed-in person's answer arrives after the page does.
    weKnow: async (subscriber?: typeof mockSubscriber) => {
      mockSubscriber = subscriber
      mockLoading = false
      await act(async () => page.rerender(<Unsubscribed {...props} />))
    },
  }
}

// What /api/cio-subscriber answers for a login, and for a cookie alone.
const login = {
  id: 'co_signed_in',
  attributes: {email: 'jane.doe@example.com'},
}
const cookieOnly = {id: 'co_cookie'}

beforeEach(() => {
  mockIdentify.mockReset().mockResolvedValue({data: {saved: true}})
  mockSubscriber = undefined
  mockLoading = true
})

test("the link's id is used, whoever is signed in", async () => {
  const page = await open({cio_id: 'co_link'})
  await page.weKnow(login)

  expect(mockIdentify.mock.calls).toEqual([['co_link', {unsubscribed: true}]])
  expect(document.body.textContent).not.toContain('This was for')
})

test('and for one kind of email', async () => {
  await open({cio_id: 'co_link', from: 'Newsletter'})

  expect(mockIdentify.mock.calls).toEqual([
    ['co_link', {unsubscribed_from_newsletter: true}],
  ])
})

test.each<[string, Record<string, string | string[]>]>([
  ['no id', {}],
  ['a malformed id', {cio_id: '../x'}],
  ['two ids', {cio_id: ['co_a', 'co_b']}],
])(
  'a link with %s uses the login, and says whose it is',
  async (_name, query) => {
    const page = await open(query)
    expect(mockIdentify).not.toHaveBeenCalled()
    await page.weKnow(login)

    expect(mockIdentify.mock.calls).toEqual([
      ['co_signed_in', {unsubscribed: true}],
    ])
    expect(document.body.textContent).toContain('This was for j•••@example.com')
    expect(document.body.textContent).not.toContain('jane')
  },
)

describe('it only claims what it did', () => {
  const done = () => screen.queryByText(/You've been unsubscribed/)
  const failed = () => screen.queryByText(/We couldn't unsubscribe you/)

  test('once the save has worked', async () => {
    let answer: (response: unknown) => void = () => {}
    mockIdentify.mockReturnValue(new Promise((resolve) => (answer = resolve)))
    await open({cio_id: 'co_link'})
    expect([done(), failed()]).toEqual([null, null])

    answer({data: {saved: true}})

    await waitFor(() => expect(done()).not.toBeNull())
    expect(failed()).toBeNull()
  })

  test("when there's nobody to unsubscribe", async () => {
    const page = await open({})
    expect([done(), failed()]).toEqual([null, null])
    await page.weKnow(undefined)

    expect(failed()).not.toBeNull()
    expect(done()).toBeNull()
    expect(mockIdentify).not.toHaveBeenCalled()
  })

  test("when there's only a cookie, which could be anyone's", async () => {
    const page = await open({})
    await page.weKnow(cookieOnly)

    expect(failed()).not.toBeNull()
    expect(mockIdentify).not.toHaveBeenCalled()
  })

  test.each<[string, () => Promise<unknown>]>([
    ['Customer.io refused it', async () => ({data: {saved: false}})],
    ['the id was no good', async () => ({data: ''})],
    [
      'the request failed',
      async () => {
        throw new Error('Network Error')
      },
    ],
  ])('when %s', async (_name, answer) => {
    mockIdentify.mockImplementation(answer)
    await open({cio_id: 'co_link'})

    await waitFor(() => expect(failed()).not.toBeNull())
    expect(done()).toBeNull()
  })
})

test('a Kit link works as it did, cookie included', async () => {
  const page = await open({from: 'thursday', ck_subscriber_id: '1'})
  await page.weKnow(cookieOnly)

  expect(mockIdentify.mock.calls).toEqual([
    ['co_cookie', {unsubscribed_from_thursday: true}],
  ])
  expect(screen.queryByText(/You've been unsubscribed/)).not.toBeNull()
})

describe('/confirmed', () => {
  test('re-subscribes someone signed in', () => {
    mockSubscriber = login
    mockLoading = false
    render(<Confirmed to="all" />)

    expect(mockIdentify.mock.calls).toEqual([
      ['co_signed_in', {unsubscribed: false}],
    ])
    expect(screen.queryByText(/You've confirmed/)).not.toBeNull()
  })

  test('asks for a login when there is only a cookie', () => {
    mockSubscriber = cookieOnly
    mockLoading = false
    render(<Confirmed to="all" />)

    expect(mockIdentify).not.toHaveBeenCalled()
    expect(screen.queryByText(/Log in to re-subscribe/)).not.toBeNull()
  })
})
