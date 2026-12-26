/**
 * @jest-environment jsdom
 * @jest-environment-options {"url": "https://www.egghead.io/"}
 *
 * What a browser has afterwards. `document.cookie` is a real cookie jar here.
 * Browsers keep one with a domain and one without as two. This jar only does so
 * below the domain, hence the www.
 */
import handler from '@/pages/api/cio-subscriber'
import {ACCESS_TOKEN_KEY} from '@/utils/auth'

const mockUser = jest.fn()
jest.mock('axios', () => {
  const axios = {
    create: () => ({
      get: async (url: string) =>
        url.includes('/users/current')
          ? {data: await mockUser()}
          : {data: {customer: {id: mockMine}}},
    }),
    put: async () => ({}),
  }
  return {__esModule: true, default: axios, ...axios}
})
jest.mock('@/lib/logging', () => ({
  withPagesApiLogging: (run: unknown) => run,
}))
jest.mock('@/utils/honeycomb-tracer', () => () => ({}))
jest.mock('@/utils/tracing-js/dist/src/index', () => ({
  setupHttpTracing: jest.fn(),
}))
jest.mock('@/utils/structured-log', () => ({logEvent: jest.fn()}))

const mockMine = 'co_00000000000000000000'
const ours = 'co_89fb0505ddca01cede0a'
const theirs = '0a1b0c2d3e4f5061'
const old = 'someone%40example.com'
const WITH = '; Path=/; Domain=.egghead.io'
const WITHOUT = '; Path=/'

const ids = () =>
  document.cookie.split('; ').filter((cookie) => cookie.startsWith('cio_id='))

/** One request, as the page makes it. */
async function ask() {
  let body: unknown
  const res: any = {
    status: () => res,
    end: () => res,
    json: (sent: unknown) => {
      body = sent
      return res
    },
    setHeader: (name: string, value: string | string[]) => {
      if (name === 'Set-Cookie') sent = [value].flat()
    },
  }
  let sent: string[] = []
  await (handler as any)(
    {method: 'GET', headers: {cookie: document.cookie}},
    res,
  )
  for (const cookie of sent) document.cookie = cookie
  return body
}

const before = {...process.env}
beforeEach(() => {
  process.env.NEXT_PUBLIC_AUTH_COOKIE_DOMAIN = '.egghead.io'
  process.env.CUSTOMER_IO_APPLICATION_API_KEY = 'made-up'
  mockUser.mockResolvedValue({contact_id: mockMine})
  for (const name of ['cio_id', ACCESS_TOKEN_KEY])
    for (const kind of [WITH, WITHOUT])
      document.cookie = `${name}=${kind}; Max-Age=0`
  expect(document.cookie).toBe('')
})
afterAll(() => {
  process.env = before
})

test('the jar keeps two', () => {
  document.cookie = `cio_id=${ours}${WITH}`
  document.cookie = `cio_id=${theirs}${WITHOUT}`
  expect(ids()).toHaveLength(2)
})

test.each([
  ['with a domain', [WITH]],
  ['without one', [WITHOUT]],
  ['both', [WITH, WITHOUT]],
])("one of Customer.io's own goes: %s", async (_name, kinds) => {
  for (const kind of kinds) document.cookie = `cio_id=${theirs}${kind}`
  expect(await ask()).toBeUndefined()
  expect(ids()).toEqual([])
})

describe.each([ours, old])('ours next to it stays: %s', (id) => {
  test.each([
    ['ours with a domain, set last', [theirs, WITHOUT], [id, WITH]],
    ['ours with a domain, set first', [id, WITH], [theirs, WITHOUT]],
    ['ours without one, set last', [theirs, WITH], [id, WITHOUT]],
    ['ours without one, set first', [id, WITHOUT], [theirs, WITH]],
  ])('%s', async (_name, first, second) => {
    for (const [value, kind] of [first, second])
      document.cookie = `cio_id=${value}${kind}`
    // At once, not only on the next page.
    expect(await ask()).toEqual({id: decodeURIComponent(id)})
    expect(ids()).toEqual([`cio_id=${id}`])
    expect(await ask()).toEqual({id: decodeURIComponent(id)})
    expect(ids()).toEqual([`cio_id=${id}`])
  })
})

// First both were wrong, then a link in a mail brought the right one.
test('a later mail link stays', async () => {
  document.cookie = `cio_id=${theirs}${WITH}`
  document.cookie = `cio_id=${theirs}${WITHOUT}`
  document.cookie = `cio_id=${ours}${WITH}`
  await ask()
  expect(ids()).toEqual([`cio_id=${ours}`])
})

describe('somebody signed in', () => {
  beforeEach(() => {
    document.cookie = `${ACCESS_TOKEN_KEY}=token${WITHOUT}`
  })

  test.each([theirs, ours])('only has their own: next to %s', async (id) => {
    document.cookie = `cio_id=${theirs}${WITH}`
    document.cookie = `cio_id=${id}${WITHOUT}`
    expect(await ask()).toEqual({id: mockMine})
    expect(ids()).toEqual([`cio_id=${mockMine}`])
  })

  test('keeps ours when we could not look them up', async () => {
    mockUser.mockRejectedValue(new Error('timeout'))
    document.cookie = `cio_id=${ours}${WITH}`
    document.cookie = `cio_id=${theirs}${WITHOUT}`
    await ask()
    expect(ids()).toEqual([`cio_id=${ours}`])
  })
})

test('ours alone is left as it is', async () => {
  document.cookie = `cio_id=${ours}${WITH}`
  expect(await ask()).toEqual({id: ours})
  expect(ids()).toEqual([`cio_id=${ours}`])
})
