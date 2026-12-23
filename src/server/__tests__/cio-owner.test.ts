/**
 * @jest-environment node
 *
 * Customer.io is looked up only for the person Rails vouched for, and the
 * profile's email and location never reach a cookie. These run the real
 * middleware, and loadCio directly, with only the network faked.
 */
import {NextRequest} from 'next/server'
import {
  ACCESS_TOKEN_KEY,
  CIO_CUSTOMER_OBJECT_KEY,
  CIO_IDENTIFIER_KEY,
  EGGHEAD_USER_COOKIE_KEY,
} from '@/config'
import {loadCio} from '@/lib/customer'
import {logEvent} from '@/utils/structured-log'
import {middleware} from '@/middleware'
import {serializeCustomerCookie} from '@/server/customer-io-cookies'
import {setCookiesForResponse} from '@/server/process-customer-cookies'

jest.mock('@/utils/structured-log', () => ({logEvent: jest.fn()}))
jest.mock('@vercel/kv', () => ({kv: {}}))
jest.mock('@upstash/ratelimit', () => ({
  Ratelimit: class {
    static slidingWindow() {}
    limit = async () => ({success: true})
  },
}))

const EMAIL = 'victim@example.com'
const CONTACT_ID = 'co_89fb0505ddca01cede0a'
const SHORT_CONTACT_ID = 'co_89fb0505ddca0'
// The full profile Customer.io returns: a member's email and rough location.
const profile = {
  id: CONTACT_ID,
  attributes: {
    pro: 'true',
    instructor: 'false',
    email: EMAIL,
    cio_city: 'Portland',
    cio_country: 'US',
    cio_latitude: '45.5',
    learner_score: '7',
  },
}
const trimmedProfile = {
  id: CONTACT_ID,
  attributes: {pro: 'true', instructor: 'false'},
}
// Not a member as far as Rails knows, so only the profile can make them one.
const railsUser = {id: 42, contact_id: CONTACT_ID, is_pro: false}

const realFetch = global.fetch
const fetchMock = jest.fn()

const isCioUrl = (url: unknown) =>
  new URL(String(url)).hostname.endsWith('customer.io')

const cioCalls = () => fetchMock.mock.calls.filter(([url]) => isCioUrl(url))

const expectOneLookupOf = (id: string) => {
  expect(cioCalls()).toHaveLength(1)
  const url = String(cioCalls()[0][0])
  expect(new URL(url).hostname).toBe('beta-api.customer.io')
  expect(url).toContain(`/customers/${id}/attributes`)
}

const railsRefuses = () =>
  new Response('', {status: 403, headers: {'x-request-id': 'r'}})
const railsKnowsThem = () =>
  new Response(JSON.stringify(railsUser), {
    status: 200,
    headers: {'x-request-id': 'r'},
  })

const mockNetwork = (rails: () => Response) =>
  fetchMock.mockImplementation(async (url: string) =>
    isCioUrl(url)
      ? new Response(JSON.stringify({customer: profile}), {status: 200})
      : rails(),
  )

const visit = (query = '', cookies: Record<string, string> = {}) => {
  const header = Object.entries(cookies)
    .map(([k, v]) => `${k}=${encodeURIComponent(v)}`)
    .join('; ')
  return middleware(
    new NextRequest(`https://egghead.io/pricing${query}`, {
      headers: header ? {cookie: header} : {},
    }),
  )
}

const customerCookie = (res: Awaited<ReturnType<typeof visit>>) => {
  const raw = res.cookies.get(CIO_CUSTOMER_OBJECT_KEY)?.value
  return raw ? JSON.parse(raw) : null
}

beforeEach(() => {
  jest.clearAllMocks()
  process.env.NEXT_PUBLIC_AUTH_COOKIE_DOMAIN = '.egghead.io'
  // Rails' address, so every URL the mock sees is a full one.
  process.env.NEXT_PUBLIC_AUTH_DOMAIN = 'https://rails.example'
  mockNetwork(railsRefuses)
  global.fetch = fetchMock as any
})

afterAll(() => {
  global.fetch = realFetch
})

// Every way an attacker could name someone else's profile from the request.
describe('a visitor-supplied Customer.io id is never looked up', () => {
  const payloads: [string, string][] = [
    ['a foreign but valid id', CONTACT_ID],
    [
      'an email + /attributes?id_type=email&x=',
      `${EMAIL}/attributes?id_type=email&x=`,
    ],
    ['the same with a # instead', `${EMAIL}/attributes?id_type=email#`],
    ['a bare email', EMAIL],
  ]

  test.each(payloads)('%s in the query', async (_name, value) => {
    const response = await visit(
      `?${CIO_IDENTIFIER_KEY}=${encodeURIComponent(value)}`,
    )

    expect(cioCalls()).toHaveLength(0)
    expect(customerCookie(response)).toBeNull()
  })

  test.each(payloads)('%s in the cio_id cookie', async (_name, value) => {
    const response = await visit('', {[CIO_IDENTIFIER_KEY]: value})

    expect(cioCalls()).toHaveLength(0)
    expect(customerCookie(response)).toBeNull()
  })

  // The user cookie isn't signed, so its contact id proves nothing.
  test('a foreign contact id in a forged user cookie', async () => {
    const response = await visit('', {
      [ACCESS_TOKEN_KEY]: 'junk',
      [EGGHEAD_USER_COOKIE_KEY]: JSON.stringify({
        id: 1,
        contact_id: CONTACT_ID,
      }),
    })

    expect(cioCalls()).toHaveLength(0)
    expect(customerCookie(response)).toBeNull()
    expect(response.headers.get('x-middleware-rewrite')).toBeNull()
  })
})

test('a member known from the user cookie is still a member, with no lookup', async () => {
  const response = await visit('', {
    [ACCESS_TOKEN_KEY]: 'a-token',
    [EGGHEAD_USER_COOKIE_KEY]: JSON.stringify({...railsUser, is_pro: true}),
  })

  expect(fetchMock).not.toHaveBeenCalled()
  expect(response.headers.get('x-middleware-rewrite')).toContain(
    '/user/membership',
  )
})

test('someone Rails confirms gets their profile, but the cookie keeps only pro and instructor', async () => {
  mockNetwork(railsKnowsThem)
  const response = await visit('', {[ACCESS_TOKEN_KEY]: 'a-token'})

  expectOneLookupOf(CONTACT_ID)
  expect(customerCookie(response)).toEqual(trimmedProfile)
  // Rails says they aren't pro, so this can only come from the profile.
  expect(response.headers.get('x-middleware-rewrite')).toContain(
    '/user/membership',
  )
})

describe('a cio_customer cookie from before, with the whole profile in it', () => {
  const oldCookies = {
    [CIO_IDENTIFIER_KEY]: CONTACT_ID,
    [CIO_CUSTOMER_OBJECT_KEY]: JSON.stringify(profile),
  }

  test('is trimmed when it belongs to the person Rails confirms', async () => {
    mockNetwork(railsKnowsThem)
    const response = await visit('', {
      [ACCESS_TOKEN_KEY]: 'a-token',
      ...oldCookies,
    })

    expect(cioCalls()).toHaveLength(0)
    expect(customerCookie(response)).toEqual(trimmedProfile)
    expect(response.cookies.get(CIO_CUSTOMER_OBJECT_KEY)?.domain).toBe(
      '.egghead.io',
    )
  })

  test('is cleared for a logged-out visitor, who keeps their cio_id', async () => {
    const response = await visit('', oldCookies)

    // Without the domain it was set with, the browser would keep it.
    expect(response.cookies.get(CIO_CUSTOMER_OBJECT_KEY)).toMatchObject({
      value: '',
      maxAge: 0,
      domain: '.egghead.io',
      path: '/',
    })
    expect(response.cookies.get(CIO_IDENTIFIER_KEY)).toBeUndefined()
    expect(cioCalls()).toHaveLength(0)
  })

  test('is cleared for someone signed in with no customer, who keeps their cio_id', async () => {
    const response = await visit('', {
      [ACCESS_TOKEN_KEY]: 'a-token',
      [EGGHEAD_USER_COOKIE_KEY]: JSON.stringify(railsUser),
      ...oldCookies,
    })

    expect(response.cookies.get(CIO_CUSTOMER_OBJECT_KEY)?.value).toBe('')
    expect(response.cookies.get(CIO_IDENTIFIER_KEY)).toBeUndefined()
    expect(cioCalls()).toHaveLength(0)
  })
})

describe("loadCio only looks up an id shaped like one of Rails' own", () => {
  test.each<[string, unknown]>([
    ['a number', 12345],
    ['an array holding a good id', [CONTACT_ID]],
    ['undefined', undefined],
    ['5,000 characters', 'a'.repeat(5000)],
    ['co_ and 5,000 characters', `co_${'a'.repeat(5000)}`],
    ['an empty string', ''],
    ['an underscore', '_'],
    ['a good id without its co_', CONTACT_ID.slice(3)],
    ['a length between the two real ones', `${SHORT_CONTACT_ID}abc`],
    ['a good id and a line break', `${CONTACT_ID}\n`],
    ['an @', EMAIL],
    ['a /', `${CONTACT_ID}/attributes`],
    ['a ?', `${CONTACT_ID}?id_type=email`],
    ['a #', `${CONTACT_ID}#`],
    ['a .', '../../admin'],
    ['an email lookup', `${EMAIL}/attributes?id_type=email&x=`],
  ])('%s makes no network call', async (_name, bad) => {
    expect(await loadCio(bad as any)).toBeNull()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  test.each([CONTACT_ID, SHORT_CONTACT_ID])('%s is looked up', async (id) => {
    await loadCio(id)

    expectOneLookupOf(id)
  })
})

describe('a failure gives no customer, and never logs the cookie or the id', () => {
  let consoleSpies: jest.SpyInstance[]

  beforeEach(() => {
    consoleSpies = (['log', 'warn', 'error'] as const).map((method) =>
      jest.spyOn(console, method).mockImplementation(() => {}),
    )
  })

  afterEach(() => {
    const calls = consoleSpies.flatMap((spy) => spy.mock.calls)
    consoleSpies.forEach((spy) => spy.mockRestore())
    jest.useRealTimers()
    expect(calls).toEqual([])
  })

  const logged = () => jest.mocked(logEvent).mock.calls

  test('when the cookie is unreadable and the network is down', async () => {
    fetchMock.mockRejectedValue(new TypeError(`no route to ${CONTACT_ID}`))

    // Broken JSON, whose parse error quotes the cookie.
    expect(await loadCio(CONTACT_ID, `${EMAIL} ${CONTACT_ID}`)).toBeNull()

    expect(logged()).toEqual([
      ['error', 'cio.customer_cookie_unreadable', {error_name: 'SyntaxError'}],
      ['error', 'cio.customer_fetch_failed', {error_name: 'TypeError'}],
    ])
  })

  test('when the body is not JSON', async () => {
    fetchMock.mockResolvedValue(new Response(`<p>${CONTACT_ID}</p>`))

    expect(await loadCio(CONTACT_ID)).toBeNull()

    expect(logged()).toEqual([
      ['error', 'cio.customer_fetch_failed', {error_name: 'SyntaxError'}],
    ])
  })

  test.each<[number, unknown[]]>([
    [404, []],
    [401, [['error', 'cio.customer_fetch_failed', {status: 401}]]],
    [500, [['error', 'cio.customer_fetch_failed', {status: 500}]]],
  ])('when Customer.io answers %i', async (status, events) => {
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({errors: [{detail: CONTACT_ID}]}), {status}),
    )

    expect(await loadCio(CONTACT_ID)).toBeNull()

    expect(logged()).toEqual(events)
  })

  const abort = (signal: AbortSignal | null | undefined, stop: () => void) =>
    signal?.addEventListener('abort', stop)

  test.each<[string, (url: string, init: RequestInit) => Promise<Response>]>([
    [
      'never answers',
      (_url, {signal}) =>
        new Promise((_resolve, reject) =>
          abort(signal, () => reject(new Error(CONTACT_ID))),
        ),
    ],
    [
      'never finishes its body',
      async (_url, {signal}) =>
        new Response(
          new ReadableStream({
            start: (stream) =>
              abort(signal, () => stream.error(new Error(CONTACT_ID))),
          }),
        ),
    ],
  ])('when Customer.io %s, after 400ms', async (_name, slow) => {
    jest.useFakeTimers()
    fetchMock.mockImplementation(slow)
    const settled = jest.fn()

    const lookup = loadCio(CONTACT_ID).then(settled)
    await jest.advanceTimersByTimeAsync(399)
    expect(settled).not.toHaveBeenCalled()
    await jest.advanceTimersByTimeAsync(1)
    await lookup

    expect(settled).toHaveBeenCalledWith(null)
    expect(logged()).toEqual([
      ['warn', 'cio.customer_fetch_failed', {error_name: 'timeout'}],
    ])
  })

  test('when a cookie cannot be set', async () => {
    const set = jest.fn((_name: string, value: string, _options: any) => {
      if (value) throw new TypeError(`bad cookie ${value}`)
    })

    setCookiesForResponse(
      {cookies: {set}} as any,
      new NextRequest('https://egghead.io/pricing'),
      railsUser,
      profile,
    )

    // Both are cleared instead.
    const cleared = set.mock.calls.filter(([, value]) => value === '')
    expect(cleared.map(([name]) => name)).toEqual([
      CIO_CUSTOMER_OBJECT_KEY,
      EGGHEAD_USER_COOKIE_KEY,
    ])
    expect(logged()).toEqual([
      [
        'error',
        'auth.set_cookie_failed',
        {cookie: 'customer', error_name: 'TypeError'},
      ],
      [
        'error',
        'auth.set_cookie_failed',
        {cookie: 'user', error_name: 'TypeError'},
      ],
    ])
  })
})

test('someone with no profile in Customer.io gets no customer cookie', async () => {
  fetchMock.mockImplementation(async (url: string) =>
    isCioUrl(url)
      ? new Response(JSON.stringify({errors: []}), {status: 404})
      : railsKnowsThem(),
  )

  const response = await visit('', {[ACCESS_TOKEN_KEY]: 'a-token'})

  expectOneLookupOf(CONTACT_ID)
  expect(response.cookies.get(CIO_CUSTOMER_OBJECT_KEY)).toBeUndefined()
  expect(response.cookies.get(CIO_IDENTIFIER_KEY)).toBeUndefined()
})

test('no customer serializes to nothing', () => {
  expect(serializeCustomerCookie(null)).toBeNull()
  expect(serializeCustomerCookie(undefined)).toBeNull()
})
