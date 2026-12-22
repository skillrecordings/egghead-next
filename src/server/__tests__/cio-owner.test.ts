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
import {middleware} from '@/middleware'

jest.mock('@/utils/structured-log', () => ({logEvent: jest.fn()}))
jest.mock('@vercel/kv', () => ({kv: {}}))
jest.mock('@upstash/ratelimit', () => ({
  Ratelimit: class {
    static slidingWindow() {}
    limit = async () => ({success: true})
  },
}))

const VICTIM_EMAIL = 'victim@example.com'
const VICTIM_ID = '89fb0505ddca01cede0a'
// The full profile Customer.io returns: a member's email and rough location.
const profile = {
  id: 'co_victim',
  attributes: {
    pro: 'true',
    instructor: 'false',
    email: VICTIM_EMAIL,
    cio_city: 'Portland',
    cio_country: 'US',
    cio_latitude: '45.5',
    learner_score: '7',
  },
}

const realFetch = global.fetch
const fetchMock = jest.fn()

const cioCalls = () =>
  fetchMock.mock.calls.filter(([url]) => String(url).includes('customer.io'))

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
  fetchMock.mockImplementation(async (url: string) =>
    url.includes('customer.io')
      ? new Response(JSON.stringify(profile), {status: 200})
      : new Response('', {status: 403, headers: {'x-request-id': 'r'}}),
  )
  global.fetch = fetchMock as any
})

afterAll(() => {
  global.fetch = realFetch
})

// Every way an attacker could name someone else's profile from the request.
describe('a visitor-supplied Customer.io id is never looked up', () => {
  const payloads: [string, string][] = [
    ['a foreign but valid id', VICTIM_ID],
    [
      'an email + /attributes?id_type=email&x=',
      `${VICTIM_EMAIL}/attributes?id_type=email&x=`,
    ],
    ['the same with a # instead', `${VICTIM_EMAIL}/attributes?id_type=email#`],
    ['a bare email', VICTIM_EMAIL],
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
})

test('a signed-in member gets their profile, but the cookie keeps only pro and instructor', async () => {
  const response = await visit('', {
    [ACCESS_TOKEN_KEY]: 'a-token',
    [EGGHEAD_USER_COOKIE_KEY]: JSON.stringify({
      id: 42,
      contact_id: VICTIM_ID,
      is_pro: true,
    }),
  })

  expect(cioCalls()).toHaveLength(1)
  // It asked by the user's own contact id, encoded, and for /attributes.
  expect(String(cioCalls()[0][0])).toContain(
    `/customers/${VICTIM_ID}/attributes`,
  )

  const cookie = customerCookie(response)
  expect(Object.keys(cookie.attributes).sort()).toEqual(['instructor', 'pro'])
  expect(JSON.stringify(cookie)).not.toContain('example.com')
  expect(JSON.stringify(cookie)).not.toContain('Portland')
  // A member is still recognised and sent to their membership page.
  expect(response.headers.get('x-middleware-rewrite')).toContain(
    '/user/membership',
  )
})

describe('loadCio refuses anything that could steer the request', () => {
  test.each([
    `${VICTIM_EMAIL}/attributes?id_type=email&x=`,
    `${VICTIM_EMAIL}/attributes?id_type=email#`,
    VICTIM_EMAIL,
    `${VICTIM_ID}/attributes?id_type=cio_id`,
    '../../admin',
  ])('%p makes no network call', async (bad) => {
    expect(await loadCio(bad)).toBeNull()
    expect(cioCalls()).toHaveLength(0)
  })

  test('a plain id is encoded into the path', async () => {
    await loadCio(VICTIM_ID)

    expect(cioCalls()).toHaveLength(1)
    expect(String(cioCalls()[0][0])).toBe(
      `https://beta-api.customer.io/v1/api//customers/${VICTIM_ID}/attributes`,
    )
  })
})
