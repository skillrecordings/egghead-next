/** @jest-environment jsdom */
import * as React from 'react'
import {act, render, renderHook, screen} from '@testing-library/react'
import useCio, {CioProvider, cioIdentify} from '@/hooks/use-cio'
import {useEmailPreference} from '@/hooks/use-email-preference'
import Confirmed, {
  getServerSideProps as confirmedProps,
} from '@/pages/confirmed'
import Unsubscribed, {
  getServerSideProps as unsubscribedProps,
} from '@/pages/unsubscribed'

// The real provider and pages, with only the network faked.
const mockGet = jest.fn()
const mockPost = jest.fn()
jest.mock('axios', () => {
  const axios = {
    get: (...args: unknown[]) => mockGet(...args),
    post: (...args: unknown[]) => mockPost(...args),
    create: () => axios,
  }
  return {__esModule: true, default: axios, ...axios}
})
jest.mock('@/lib/logging', () => ({withSSRLogging: (fn: unknown) => fn}))
jest.mock('@/utils/honeycomb-tracer', () => () => ({}))
jest.mock('@/utils/tracing-js/dist/src/index', () => ({
  setupHttpTracing: jest.fn(),
}))

// What /api/cio-subscriber answers for a login, and for a cookie alone.
const login = {id: 'co_signed_in', attributes: {email: 'jane.doe@example.com'}}
const cookieOnly = {id: 'co_cookie'}
const never = () => new Promise(() => {})

type Query = Record<string, string | string[]>
const settle = () => act(async () => {})

async function open(Page: any, getProps: any, query: Query) {
  const {props} = await getProps({query})
  render(
    <CioProvider>
      <Page {...props} />
    </CioProvider>,
  )
  await settle()
}
const unsubscribe = (query: Query = {}) =>
  open(Unsubscribed, unsubscribedProps, query)
const resubscribe = (query: Query = {}) =>
  open(Confirmed, confirmedProps, query)

// The provider also posts the id by itself, with nothing to save.
const saves = () =>
  mockPost.mock.calls
    .filter(([, attributes]) => attributes)
    .map(([url, attributes]) => [url.split('/').pop(), attributes])
const text = () => document.body.textContent

const DONE = "You've been unsubscribed"
const FAILED = "We couldn't unsubscribe you from this link."

beforeEach(() => {
  mockGet.mockReset().mockImplementation(never)
  mockPost.mockReset().mockResolvedValue({data: {saved: true}})
})
afterEach(() => jest.useRealTimers())

describe('/unsubscribed, who it acts on', () => {
  test("the link's id, whoever is signed in", async () => {
    mockGet.mockResolvedValue({data: login})
    await unsubscribe({cio_id: 'co_link'})

    expect(saves()).toEqual([['co_link', {unsubscribed: true}]])
    expect(text()).toContain(DONE)
    expect(text()).not.toContain('This was for')
  })

  test('and for one kind of email', async () => {
    await unsubscribe({cio_id: 'co_link', from: 'Newsletter'})

    expect(saves()).toEqual([['co_link', {unsubscribed_from_newsletter: true}]])
    expect(screen.getByRole('link', {name: 'click here'})).toHaveProperty(
      'href',
      expect.stringContaining('/confirmed?to=Newsletter'),
    )
  })

  test.each<[string, Query]>([
    ['two kinds', {from: ['a', 'b']}],
    ['odd characters', {from: 'a&to=b c'}],
    ['nothing', {from: ''}],
  ])('all of it when the link names %s', async (_name, query) => {
    await unsubscribe({cio_id: 'co_link', ...query})

    expect(saves()).toEqual([['co_link', {unsubscribed: true}]])
  })

  test.each<[string, Query]>([
    ['no id', {}],
    ['a malformed id', {cio_id: '../x'}],
    ['two ids', {cio_id: ['co_a', 'co_b']}],
  ])('the login for a link with %s, saying whose it is', async (_n, query) => {
    mockGet.mockResolvedValue({data: login})
    await unsubscribe(query)

    expect(saves()).toEqual([['co_signed_in', {unsubscribed: true}]])
    expect(text()).toContain(
      'This was for j•••@example.com, the account signed in on this browser. Not you?',
    )
    expect(text()).not.toContain('jane')
  })

  test.each([undefined, null, 42, ['jane@example.com'], 'jane', '@jane'])(
    'without showing %p as an address',
    async (email) => {
      mockGet.mockResolvedValue({data: {...login, attributes: {email}}})
      await unsubscribe()

      expect(text()).toContain(
        'This was for the account signed in on this browser. Not you?',
      )
      expect(text()).not.toContain('jane')
    },
  )

  test('an address with a line break is still masked', async () => {
    const email = 'jane\ndoe@example.com'
    mockGet.mockResolvedValue({data: {...login, attributes: {email}}})
    await unsubscribe()

    expect(text()).toContain('This was for j•••@example.com, the account')
  })

  test('a Kit link works as it did, cookie included', async () => {
    mockGet.mockResolvedValue({data: cookieOnly})
    await unsubscribe({from: 'thursday', ck_subscriber_id: '1'})

    expect(saves()).toEqual([['co_cookie', {unsubscribed_from_thursday: true}]])
    expect(text()).toContain(DONE)
  })
})

describe('/unsubscribed only claims what it did', () => {
  test('and says so while it waits', async () => {
    let answer: (response: unknown) => void = () => {}
    mockPost.mockReturnValue(new Promise((resolve) => (answer = resolve)))
    await unsubscribe({cio_id: 'co_link'})
    expect(text()).toBe('Unsubscribing…')

    answer({data: {saved: true}})
    await settle()

    expect(text()).toContain(DONE)
  })

  test.each<[string, () => Promise<unknown>]>([
    ['nobody is known', async () => ({data: ''})],
    ["there's only a cookie", async () => ({data: cookieOnly})],
    ['the lookup fails', () => Promise.reject(new Error('Network Error'))],
  ])('when %s', async (_name, lookup) => {
    mockGet.mockImplementation(lookup)
    await unsubscribe()

    expect(text()).toContain(FAILED)
    expect(saves()).toEqual([])
  })

  describe.each<[string, Query]>([
    ['a link', {cio_id: 'co_link'}],
    ['a login', {}],
  ])('from %s', (_from, query) => {
    beforeEach(() => mockGet.mockResolvedValue({data: login}))

    test.each<[string, () => Promise<unknown>]>([
      ['some of it was dropped', async () => ({data: {saved: false}})],
      ['the id was no good', async () => ({data: ''})],
      [
        'Customer.io refused it',
        () => Promise.reject({response: {status: 502}}),
      ],
    ])('when %s', async (_name, answer) => {
      mockPost.mockImplementation(answer)
      await unsubscribe(query)

      expect(text()).toContain(FAILED)
      expect(text()).not.toContain(DONE)
      expect(text()).not.toContain('This was for')
    })
  })

  test.each(['lookup', 'save'])('when the %s hangs', async (hangs) => {
    jest.useFakeTimers()
    if (hangs === 'save') mockPost.mockImplementation(never)
    await unsubscribe(hangs === 'save' ? {cio_id: 'co_link'} : {})
    await act(() => jest.advanceTimersByTimeAsync(7999))
    expect(text()).toBe('Unsubscribing…')

    await act(() => jest.advanceTimersByTimeAsync(1))

    expect(text()).toContain(FAILED)
  })

  test('and says it worked if the save gets there after that', async () => {
    jest.useFakeTimers()
    let answer: (response: unknown) => void = () => {}
    mockPost.mockReturnValue(new Promise((resolve) => (answer = resolve)))
    await unsubscribe({cio_id: 'co_link'})
    await act(() => jest.advanceTimersByTimeAsync(8000))
    expect(text()).toContain(FAILED)

    answer({data: {saved: true}})
    await settle()

    expect(text()).toContain(DONE)
    expect(text()).not.toContain(FAILED)
  })

  test("an answer about somebody else doesn't count", async () => {
    const answers: Record<string, (response: unknown) => void> = {}
    mockPost.mockImplementation(
      (url: string) =>
        new Promise((resolve) => (answers[url.split('/').pop()!] = resolve)),
    )
    const {result, rerender} = renderHook(
      ({id}) => useEmailPreference(id, 'all', true),
      {initialProps: {id: 'co_first'}},
    )
    rerender({id: 'co_second'})

    answers.co_first({data: {saved: true}})
    await settle()
    expect(result.current.saved).toBeUndefined()

    answers.co_second({data: {saved: false}})
    await settle()
    expect(result.current.saved).toBe(false)
  })
})

describe('/confirmed', () => {
  const CONFIRMED = "You've confirmed your subscription"
  const COULD_NOT = "We couldn't re-subscribe you."

  test('re-subscribes someone signed in', async () => {
    mockGet.mockResolvedValue({data: login})
    await resubscribe()

    expect(saves()).toEqual([['co_signed_in', {unsubscribed: false}]])
    expect(text()).toContain(CONFIRMED)
  })

  test('to one kind of email', async () => {
    mockGet.mockResolvedValue({data: login})
    await resubscribe({to: 'Newsletter'})

    expect(saves()).toEqual([
      ['co_signed_in', {unsubscribed_from_newsletter: false}],
    ])
  })

  test("says so when it wasn't saved", async () => {
    mockGet.mockResolvedValue({data: login})
    mockPost.mockResolvedValue({data: {saved: false}})
    await resubscribe()

    expect(text()).toContain(COULD_NOT)
    expect(text()).not.toContain(CONFIRMED)
  })

  test('says so when the lookup fails, and not to log in', async () => {
    mockGet.mockRejectedValue(new Error('timeout of 7000ms exceeded'))
    await resubscribe()

    expect(text()).toContain(COULD_NOT)
    expect(text()).not.toContain('Log in')
  })

  test.each(['lookup', 'save'])('says so when the %s hangs', async (hangs) => {
    jest.useFakeTimers()
    if (hangs === 'save') {
      mockGet.mockResolvedValue({data: login})
      mockPost.mockImplementation(never)
    }
    await resubscribe()
    expect(text()).toBe('Re-subscribing…')

    await act(() => jest.advanceTimersByTimeAsync(8000))

    expect(text()).toContain(COULD_NOT)
  })

  test("asks for a login when there's only a cookie", async () => {
    mockGet.mockResolvedValue({data: cookieOnly})
    await resubscribe()

    expect(saves()).toEqual([])
    expect(text()).toContain('Log in to re-subscribe')
  })
})

test('the shared cioIdentify still rejects', async () => {
  const refused = new Error('502')
  mockPost.mockRejectedValue(refused)

  await expect(cioIdentify('co_someone', {})).rejects.toBe(refused)
})

test("a refusal is no trouble for a caller that doesn't wait", async () => {
  const unhandled = jest.fn()
  process.on('unhandledRejection', unhandled)
  mockGet.mockResolvedValue({data: cookieOnly})
  mockPost.mockImplementation(() => Promise.reject(new Error('502')))
  const Theme = () => {
    const {cioIdentify} = useCio()
    return (
      <button onClick={() => cioIdentify('co_x', {theme_preference: 'dark'})} />
    )
  }
  render(
    <CioProvider>
      <Theme />
    </CioProvider>,
  )
  await settle()
  screen.getByRole('button').click()
  // Node reports one only once its queues are empty.
  await new Promise((resolve) => setTimeout(resolve, 20))
  process.off('unhandledRejection', unhandled)

  expect(saves()).toEqual([['co_x', {theme_preference: 'dark'}]])
  expect(unhandled).not.toHaveBeenCalled()
})

test('the lookup gives up before the pages do', async () => {
  await unsubscribe()

  expect(mockGet).toHaveBeenCalledWith('/api/cio-subscriber', {timeout: 7000})
})
