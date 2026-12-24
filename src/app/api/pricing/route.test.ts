import {NextRequest} from 'next/server'
import axios from 'axios'
import {getRedis} from '@/lib/upstash-redis'
import {logEvent} from '@/utils/structured-log'
import {GET} from './route'

jest.mock('axios', () => ({get: jest.fn()}))
jest.mock('@/utils/auth', () => ({ACCESS_TOKEN_KEY: 'session'}))
jest.mock('@/lib/logging', () => ({
  withAppApiLogging: (handler: unknown) => handler,
}))
jest.mock('@/lib/upstash-redis', () => ({getRedis: jest.fn()}))
jest.mock('@/utils/structured-log', () => ({logEvent: jest.fn()}))
jest.mock('@vercel/functions', () => ({
  geolocation: () => ({country: 'BR', city: 'Recife', countryRegion: 'PE'}),
  ipAddress: () => '192.0.2.1',
}))

const rails = jest.mocked(axios.get)
const redis = {get: jest.fn().mockResolvedValue(null), set: jest.fn()}
const request = (query = '', signedIn = true) =>
  GET(
    new NextRequest(`https://egghead.io/api/pricing${query}`, {
      headers: signedIn ? {cookie: 'session=fixture'} : {},
    }),
  )
const refusal = (status: number) => ({
  response: {status, data: {error: 'refused'}},
})
const warnings = () =>
  jest.mocked(logEvent).mock.calls.filter(([level]) => level === 'warn')
const price = {plans: [{quantity: 1}]}

beforeEach(() => {
  jest.clearAllMocks()
  rails.mockReset()
  ;(getRedis as jest.Mock).mockReturnValue(redis)
})

function expectPrivate(response: Response) {
  expect(response.headers.get('cache-control')).toBe('private, no-store')
  expect(response.headers.has('vercel-cdn-cache-control')).toBe(false)
  expect(getRedis).not.toHaveBeenCalled()
  expect(redis.set).not.toHaveBeenCalled()
}

test.each([403, 401])(
  'a signed-in %i retries once with the same query and location, without authorization',
  async (status) => {
    rails
      .mockRejectedValueOnce(refusal(status))
      .mockResolvedValueOnce({data: price})
    const response = await request(
      '?coupon=ABC%2B1&dc=abc%26def&en=one%3Dtwo&quantity=3',
    )
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual(price)
    expectPrivate(response)
    expect(response.headers.get('x-pricing-cache')).toBe('skip')
    expect(rails).toHaveBeenCalledTimes(2)
    const [[url, first], [retryUrl, retry]] = rails.mock.calls
    expect(retryUrl).toBe(url)
    expect(retry?.params).toEqual({
      coupon: 'ABC+1',
      dc: 'abc&def',
      en: 'one=two',
      quantity: '3',
    })
    expect(retry?.params).toEqual(first?.params)
    const {Authorization, ...publicHeaders} = first?.headers ?? {}
    expect(Boolean(Authorization)).toBe(true)
    expect(retry?.headers).toEqual(publicHeaders)
    expect(retry?.headers).toMatchObject({
      'x-vercel-ip-country': 'BR',
      'x-vercel-ip-city': 'Recife',
      'x-vercel-ip-country-region': 'PE',
      'x-forwarded-for': '192.0.2.1',
    })
    expect(warnings()).toEqual([
      ['warn', 'pricing.proxy.retry_anonymous', {rails_status: status}],
    ])
    expect(
      jest
        .mocked(logEvent)
        .mock.calls.some(([, event]) => event === 'pricing.proxy.error'),
    ).toBe(false)
  },
)

test('the retry does not seed the public memory or Redis cache', async () => {
  rails
    .mockRejectedValueOnce(refusal(403))
    .mockResolvedValueOnce({data: price})
    .mockResolvedValueOnce({data: {public: true}})
  expectPrivate(await request())
  const guest = await request('', false)
  expect(guest.headers.get('x-pricing-cache')).toBe('miss')
  expect(await guest.json()).toEqual({public: true})
  expect(rails).toHaveBeenCalledTimes(3)
  expect(redis.set).toHaveBeenCalledTimes(1)
  expect((await request('', false)).headers.get('x-pricing-cache')).toBe(
    'memory_hit',
  )
})

test.each([401, 403])(
  'no login: passes through a %i without retry',
  async (status) => {
    rails.mockRejectedValueOnce(refusal(status))
    const response = await request('?quantity=4', false)
    expect(response.status).toBe(status)
    expect(rails).toHaveBeenCalledTimes(1)
    expect(warnings()).toEqual([])
  },
)

test.each([403, 502])(
  'a failed retry returns its %i and body without a third call',
  async (status) => {
    rails.mockRejectedValueOnce(refusal(401)).mockRejectedValueOnce({
      response: {status, data: {error: 'second failure'}},
    })
    const response = await request()
    expect(response.status).toBe(status)
    expect(await response.json()).toEqual({error: 'second failure'})
    expectPrivate(response)
    expect(rails).toHaveBeenCalledTimes(2)
    expect(warnings()).toHaveLength(1)
  },
)

test('a server error is not retried', async () => {
  rails.mockRejectedValueOnce(refusal(500))
  expect((await request()).status).toBe(500)
  expect(rails).toHaveBeenCalledTimes(1)
  expect(warnings()).toEqual([])
})

test('signed-in success still skips shared caches and makes one request', async () => {
  rails.mockResolvedValueOnce({data: price})
  const response = await request()
  expect(await response.json()).toEqual(price)
  expect(response.headers.get('x-pricing-cache')).toBe('skip')
  expect(getRedis).not.toHaveBeenCalled()
  expect(rails).toHaveBeenCalledTimes(1)
  expect(warnings()).toEqual([])
})
