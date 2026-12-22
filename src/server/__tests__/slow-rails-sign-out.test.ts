/**
 * @jest-environment node
 *
 * A login is only deleted when Rails refuses it, never because Rails was slow
 * or down. These run the real middleware with only the network faked.
 */
import {NextRequest} from 'next/server'
import {ACCESS_TOKEN_KEY, EGGHEAD_USER_COOKIE_KEY} from '@/config'
import {logEvent} from '@/utils/structured-log'
import {middleware} from '@/middleware'

jest.mock('@/utils/structured-log', () => ({logEvent: jest.fn()}))
jest.mock('@vercel/kv', () => ({kv: {}}))
jest.mock('@upstash/ratelimit', () => ({
  Ratelimit: class {
    static slidingWindow() {}
    limit = async () => ({success: true})
  },
}))

const member = {id: 42, email: 'member@example.com', is_pro: true}
const realFetch = global.fetch
const fetchMock = jest.fn()

const visit = (userCookie?: string, path = '/pricing') => {
  const cookies = [`${ACCESS_TOKEN_KEY}=a-token`]
  if (userCookie) {
    cookies.push(`${EGGHEAD_USER_COOKIE_KEY}=${encodeURIComponent(userCookie)}`)
  }
  return middleware(
    new NextRequest(`https://egghead.io${path}`, {
      headers: {cookie: cookies.join('; ')},
    }),
  )
}

const railsAnswers = (body: string, status: number) =>
  fetchMock.mockImplementation(async () => new Response(body, {status}))

// Rails never answers. Like the real fetch, it stops when it's told to.
const railsHangs = () =>
  fetchMock.mockImplementation(
    (_url: string, {signal}: RequestInit) =>
      new Promise((_resolve, reject) =>
        signal?.addEventListener('abort', () => reject(new Error('aborted'))),
      ),
  )

// The headers arrive but the body never does.
const railsStalls = () =>
  fetchMock.mockImplementation(async (_url: string, {signal}: RequestInit) => {
    const body = new ReadableStream({
      start: (stream) =>
        signal?.addEventListener('abort', () =>
          stream.error(new Error('aborted')),
        ),
    })
    return new Response(body, {status: 200})
  })

beforeEach(() => {
  jest.clearAllMocks()
  fetchMock.mockReset()
  global.fetch = fetchMock as any
})

afterAll(() => {
  global.fetch = realFetch
})

describe("when we can't tell who someone is", () => {
  test.each<[string, () => void, Record<string, unknown>]>([
    ['Rails is too slow', railsHangs, {reason: 'timeout'}],
    ['the body stalls', railsStalls, {reason: 'timeout'}],
    [
      'the network fails',
      () => fetchMock.mockRejectedValue(new Error('ECONNRESET')),
      {reason: 'network_error'},
    ],
    [
      'Rails limits us',
      () => railsAnswers('Retry later\n', 429),
      {reason: 'http_error', http_status: 429},
    ],
    [
      'Rails breaks with HTML',
      () => railsAnswers('<h1>Sorry</h1>', 502),
      {reason: 'http_error', http_status: 502},
    ],
    [
      'Rails breaks with JSON',
      () => railsAnswers('{"message":"There is something wrong"}', 500),
      {reason: 'http_error', http_status: 500},
    ],
    [
      'a firewall blocks us',
      () => railsAnswers('Forbidden\n', 403),
      {reason: 'blocked', http_status: 403},
    ],
    [
      "the answer isn't JSON",
      () => railsAnswers('<html></html>', 200),
      {reason: 'not_json', http_status: 200},
    ],
    [
      'the answer has nobody in it',
      () => railsAnswers('{"discount_price":100}', 200),
      {reason: 'no_user_id', http_status: 200},
    ],
  ])('%s: the login stays', async (_name, rails, logged) => {
    rails()
    const response = await visit()

    expect(response.headers.get('set-cookie')).toBeNull()
    expect(response.headers.get('x-middleware-rewrite')).toBeNull()
    expect(response.headers.get('cache-control')).toBe('private, no-store')
    expect(logEvent).toHaveBeenCalledTimes(1)
    expect(logEvent).toHaveBeenCalledWith(
      'warn',
      'auth.current_user_unknown',
      logged,
    )
  })

  test('a user cookie we cannot read is left alone too', async () => {
    railsAnswers('', 503)
    const response = await visit('not json')

    expect(response.headers.get('set-cookie')).toBeNull()
  })

  test('search leaves the login alone too', async () => {
    railsAnswers('', 503)
    const response = await visit(undefined, '/q')

    expect(response.headers.get('set-cookie')).toBeNull()
  })
})

describe('when Rails answers', () => {
  test.each([
    ['an empty 403, which is what Rails sends', '', 403],
    ['a 401', '{"error":"invalid_token"}', 401],
  ])('%s signs them out and saves no user', async (_name, body, status) => {
    railsAnswers(body, status)
    const response = await visit()

    expect(response.cookies.get(ACCESS_TOKEN_KEY)).toMatchObject({
      value: '',
      maxAge: 0,
    })
    expect(response.cookies.get(EGGHEAD_USER_COOKIE_KEY)).toBeUndefined()
    expect(logEvent).not.toHaveBeenCalled()
  })

  test('a good token saves the user and keeps the login', async () => {
    railsAnswers(JSON.stringify(member), 200)
    const response = await visit()

    expect(
      JSON.parse(response.cookies.get(EGGHEAD_USER_COOKIE_KEY)!.value),
    ).toEqual(member)
    expect(response.cookies.get(ACCESS_TOKEN_KEY)).toBeUndefined()
    expect(response.headers.get('x-middleware-rewrite')).toContain(
      '/user/membership',
    )
  })

  test('an error saved as the user by the old code gets replaced', async () => {
    railsAnswers(JSON.stringify(member), 200)
    const response = await visit('{"error":"invalid_token"}')

    expect(
      JSON.parse(response.cookies.get(EGGHEAD_USER_COOKIE_KEY)!.value),
    ).toEqual(member)
  })

  test("a usable user cookie means we don't ask Rails", async () => {
    const response = await visit(JSON.stringify(member))

    expect(fetchMock).not.toHaveBeenCalled()
    expect(response.headers.get('set-cookie')).toBeNull()
  })
})
