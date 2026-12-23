/**
 * @jest-environment node
 *
 * The `eh_user` cookie has to fit in a browser, whatever someone has bought.
 * These run the real middleware with only the network faked.
 */
import {NextRequest} from 'next/server'
import {ACCESS_TOKEN_KEY, EGGHEAD_USER_COOKIE_KEY} from '@/config'
import {extractUserContext} from '@/lib/logging'
import {middleware} from '@/middleware'
import {serializeUserCookie} from '@/utils/user-cookie'

const mockLimit = jest.fn()
jest.mock('@/utils/structured-log', () => ({logEvent: jest.fn()}))
jest.mock('@vercel/kv', () => ({kv: {}}))
jest.mock('@upstash/ratelimit', () => ({
  Ratelimit: class {
    static slidingWindow() {}
    limit = () => mockLimit()
  },
}))

const slim = {id: 42, is_pro: true, is_instructor: false}

const purchase = {
  id: 100000,
  guid: '00000000-0000-0000-0000-000000000000',
  price: '100.0',
  slug: 'some-course-bundle',
  title: 'Some Course Bundle',
  type: 'Playlist',
  site: 'some_site',
  url: 'https://rails.example/api/v1/sellable_purchases/00000000-0000-0000-0000-000000000000',
  progress_url:
    'https://rails.example/api/v1/bundles/some-course-bundle/progress',
  purchase_state: 'paid',
  created_at: '2020-01-01T00:00:00.000Z',
}

const heavyBuyer = {
  ...slim,
  email: 'member@example.com',
  contact_id: 'co_0000000000000',
  name: 'Sample Member',
  avatar_url: 'https://avatars.example/a.png',
  roles: ['user'],
  accounts: [{slug: 'account-000000', role: 'owner'}],
  purchased: Array(50).fill(purchase),
}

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

const savedUser = (response: Awaited<ReturnType<typeof visit>>) =>
  response.cookies.get(EGGHEAD_USER_COOKIE_KEY)?.value

beforeEach(() => {
  fetchMock.mockReset()
  mockLimit.mockReset().mockResolvedValue({success: true})
  global.fetch = fetchMock as any
})

afterAll(() => {
  global.fetch = realFetch
})

const railsSays = (user: unknown) =>
  fetchMock.mockImplementation(async (url: string) =>
    url.includes('/users/current')
      ? new Response(JSON.stringify(user), {status: 200})
      : new Response('{}', {status: 200}),
  )

test('someone with 50 purchases gets a cookie that fits', async () => {
  railsSays(heavyBuyer)
  const saved = savedUser(await visit())!

  expect(encodeURIComponent(JSON.stringify(heavyBuyer)).length).toBeGreaterThan(
    4096,
  )
  expect(
    `${EGGHEAD_USER_COOKIE_KEY}=${encodeURIComponent(saved)}`.length,
  ).toBeLessThan(4000)
  expect(JSON.parse(saved)).toEqual(slim)
})

describe('a cookie saved before this change', () => {
  const oldCookie = JSON.stringify({
    ...slim,
    email: 'member@example.com',
    contact_id: 'co_0000000000000',
    name: 'Sample Member',
    purchased: [purchase],
  })

  test('still signs them in, and is replaced with the small one', async () => {
    railsSays(heavyBuyer)
    const response = await visit(oldCookie)

    expect(response.headers.get('x-middleware-rewrite')).toContain(
      '/user/membership',
    )
    expect(JSON.parse(savedUser(response)!)).toEqual(slim)
    expect(
      fetchMock.mock.calls.some(([url]) =>
        String(url).includes('/users/current'),
      ),
    ).toBe(false)
  })

  test('the small one is left alone after that', async () => {
    railsSays(heavyBuyer)
    const saved = savedUser(await visit(oldCookie))!

    expect(savedUser(await visit(saved))).toBeUndefined()
  })

  test('our logs find the user id in either', () => {
    const userId = (cookie: string) =>
      extractUserContext(`eh_user=${encodeURIComponent(cookie)}`).user_id

    expect(userId(oldCookie)).toBe(42)
    expect(userId(JSON.stringify(slim))).toBe(42)
  })
})

test('it is the same size and shape whatever Rails sends', () => {
  expect(serializeUserCookie({...slim, id: '42', name: 'x'.repeat(5000)})).toBe(
    JSON.stringify(slim),
  )
})

test.each([{}, {is_pro: 'false', is_instructor: 'true'}, {is_pro: 1}])(
  'only true makes someone a member or instructor: %p',
  (flags) => {
    expect(serializeUserCookie({id: 42, ...flags})).toBe(
      JSON.stringify({id: 42, is_pro: false, is_instructor: false}),
    )
  },
)

test('a member who is also an instructor keeps both', () => {
  const both = {id: 42, is_pro: true, is_instructor: true}
  expect(serializeUserCookie(both)).toBe(JSON.stringify(both))
})

test.each([null, undefined, {}, {id: 'abc'}, {id: null}, {id: 0}, {id: 1.5}])(
  'someone without a real id has no cookie: %p',
  (user) => {
    expect(serializeUserCookie(user)).toBeNull()
  },
)

test.each(['/pricing', '/q'])(
  'a logged-out visit to %s sets no cookie',
  async (path) => {
    const response = await middleware(
      new NextRequest(`https://egghead.io${path}`),
    )

    expect(response.headers.get('set-cookie')).toBeNull()
    expect(fetchMock).not.toHaveBeenCalled()
  },
)

describe('search', () => {
  beforeEach(() => mockLimit.mockResolvedValue({success: false}))

  test('limits someone signed in without a membership', async () => {
    const response = await visit(
      JSON.stringify({...slim, is_pro: false, email: 'member@example.com'}),
      '/q',
    )

    expect(response.headers.get('location')).toContain('/blocked')
  })

  test("doesn't limit a member", async () => {
    const response = await visit(JSON.stringify(slim), '/q')

    expect(response.headers.get('location')).toBeNull()
    expect(mockLimit).not.toHaveBeenCalled()
  })
})
