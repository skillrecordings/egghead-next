/**
 * @jest-environment node
 *
 * A login is only deleted when Rails refuses it, never because Rails was slow
 * or down. These run the real middleware with only the network faked.
 */
import {NextRequest} from 'next/server'
import {
  ACCESS_TOKEN_KEY,
  CIO_CUSTOMER_OBJECT_KEY,
  CIO_IDENTIFIER_KEY,
  EGGHEAD_USER_COOKIE_KEY,
} from '@/config'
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
// What the user cookie keeps of them.
const saved = {id: 42, is_pro: true, is_instructor: false}
const realFetch = global.fetch
const fetchMock = jest.fn()

const visit = (
  userCookie?: string,
  path = '/pricing',
  otherCookies: string[] = [],
) => {
  const cookies = [`${ACCESS_TOKEN_KEY}=a-token`, ...otherCookies]
  if (userCookie) {
    cookies.push(`${EGGHEAD_USER_COOKIE_KEY}=${encodeURIComponent(userCookie)}`)
  }
  return middleware(
    new NextRequest(`https://egghead.io${path}`, {
      headers: {cookie: cookies.join('; ')},
    }),
  )
}

const answers = (body: string, status: number, headers = {}) =>
  fetchMock.mockImplementation(
    async () => new Response(body, {status, headers}),
  )

// Rails puts this header on its own answers. Things in front of it don't.
const railsAnswers = (body: string, status: number) =>
  answers(body, status, {'x-request-id': 'a-request'})

// Customer.io's cookies, which say they're a member without saying who's
// signed in.
const customer = {id: 'cio-1', attributes: {pro: 'true'}}
const memberCookies = [
  `${CIO_IDENTIFIER_KEY}=${customer.id}`,
  `${CIO_CUSTOMER_OBJECT_KEY}=${encodeURIComponent(JSON.stringify(customer))}`,
]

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
      'the origin check blocks us',
      () => answers('Forbidden\n', 403),
      {reason: 'blocked', http_status: 403},
    ],
    [
      'Rails sends a 403 that says something',
      () => railsAnswers('{"message":"Not here"}', 403),
      {reason: 'blocked', http_status: 403},
    ],
    [
      'something in front of Rails sends an empty 403',
      () => answers('', 403),
      {reason: 'blocked', http_status: 403},
    ],
    [
      'something in front of Rails sends a 401',
      () => answers('', 401),
      {reason: 'blocked', http_status: 401},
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

  test("a member isn't asked to log in", async () => {
    railsAnswers('', 503)
    const response = await visit(undefined, '/pricing', memberCookies)

    expect(response.headers.get('x-middleware-rewrite')).toBeNull()
    // Their login stays. Only the saved Customer.io profile goes.
    expect(response.cookies.getAll()).toEqual([
      expect.objectContaining({name: CIO_CUSTOMER_OBJECT_KEY, value: ''}),
    ])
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
    ['a 403 with only a line break in it', '\n', 403],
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

  test('a refused token clears a user cookie with no id as well', async () => {
    railsAnswers('', 403)
    const response = await visit('{"error":"invalid_token"}')

    for (const name of [ACCESS_TOKEN_KEY, EGGHEAD_USER_COOKIE_KEY]) {
      expect(response.cookies.get(name)).toMatchObject({value: '', maxAge: 0})
    }
  })

  test('a Customer.io cookie alone no longer routes a visitor anywhere', async () => {
    // Membership comes from the token now, not a client-set cookie.
    railsAnswers('', 403)
    const response = await visit(undefined, '/pricing', memberCookies)

    expect(response.headers.get('x-middleware-rewrite')).toBeNull()
    // Rails refused the login, so its `cio_id` goes too: ours, and the
    // browser's, which has no domain.
    const cleared = (response.headers as any)
      .getSetCookie()
      .filter((line: string) => line.startsWith(`${CIO_IDENTIFIER_KEY}=;`))
    expect(cleared).toHaveLength(2)
    // Only Rails was asked, not Customer.io.
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(String(fetchMock.mock.calls[0][0])).toContain(
      '/api/v1/users/current',
    )
  })

  test('a good token saves the user and keeps the login', async () => {
    railsAnswers(JSON.stringify(member), 200)
    const response = await visit()

    expect(
      JSON.parse(response.cookies.get(EGGHEAD_USER_COOKIE_KEY)!.value),
    ).toEqual(saved)
    expect(response.cookies.get(ACCESS_TOKEN_KEY)).toBeUndefined()
    expect(response.headers.get('x-middleware-rewrite')).toContain(
      '/user/membership',
    )
  })

  test('the saved user lasts two days', async () => {
    railsAnswers(JSON.stringify(member), 200)
    const response = await visit()

    expect(response.headers.get('set-cookie')).toMatch(
      /eh_user=[^;]+;.*Max-Age=172800(;|$)/i,
    )
  })

  test('an error saved as the user by the old code gets replaced', async () => {
    railsAnswers(JSON.stringify(member), 200)
    const response = await visit('{"error":"invalid_token"}')

    expect(
      JSON.parse(response.cookies.get(EGGHEAD_USER_COOKIE_KEY)!.value),
    ).toEqual(saved)
  })

  test.each(['/lessons/some-lesson', '/courses/some-course'])(
    "%s doesn't ask Rails or touch cookies",
    async (path) => {
      const response = await visit(undefined, path)

      expect(fetchMock).not.toHaveBeenCalled()
      expect(response.headers.get('set-cookie')).toBeNull()
    },
  )

  test("a usable user cookie means we don't ask Rails", async () => {
    const response = await visit(JSON.stringify(saved))

    expect(fetchMock).not.toHaveBeenCalled()
    expect(response.headers.get('set-cookie')).toBeNull()
  })
})
