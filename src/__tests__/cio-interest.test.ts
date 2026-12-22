/**
 * @jest-environment node
 */
import {NextRequest} from 'next/server'
import {POST} from '@/app/api/cio/interest/route'
import {logEvent} from '@/utils/structured-log'

const mockPost = jest.fn()
const mockPut = jest.fn()
const mockCioGet = jest.fn()
const mockLimit = jest.fn()

jest.mock('axios', () => {
  const axios = {
    create: () => ({get: (...args: unknown[]) => mockCioGet(...args)}),
    post: (...args: unknown[]) => mockPost(...args),
    put: (...args: unknown[]) => mockPut(...args),
  }
  return {__esModule: true, default: axios, ...axios}
})
jest.mock('@vercel/kv', () => ({kv: {}}))
jest.mock('@vercel/functions', () => ({
  ipAddress: (req: Request) => req.headers.get('x-real-ip') ?? undefined,
}))
jest.mock('@upstash/ratelimit', () => ({
  Ratelimit: Object.assign(
    class {
      limit = (...args: unknown[]) => mockLimit(...args)
    },
    {slidingWindow: jest.fn()},
  ),
}))
jest.mock('@/lib/customer-io', () => ({
  ENCODED_CUSTOMER_IO_TRACKING_API_CREDENTIALS: 'test-credentials',
}))
jest.mock('@/utils/structured-log', () => ({logEvent: jest.fn()}))

const GUID = 'guid-1234'
const EMAIL = 'visitor@example.com'
const env = {...process.env}

beforeEach(() => {
  jest.clearAllMocks()
  process.env.EGGHEAD_SUPPORT_BOT_TOKEN = 'bot-token'
  mockPost.mockResolvedValue({data: {email: EMAIL, contact_id: GUID}})
  mockPut.mockResolvedValue({data: {}})
  mockCioGet.mockRejectedValue({response: {status: 404}})
  mockLimit.mockResolvedValue({success: true})
})
afterAll(() => {
  process.env = env
})

async function submit(body: unknown, headers: Record<string, string> = {}) {
  const res = await POST(
    new NextRequest('https://egghead.io/api/cio/interest', {
      method: 'POST',
      body: typeof body === 'string' ? body : JSON.stringify(body),
      headers: {
        'content-type': 'application/json',
        'sec-fetch-site': 'same-origin',
        ...headers,
      },
    }),
  )
  return {
    status: res.status,
    body: await res.text(),
    headers: JSON.stringify([...res.headers]),
  }
}

const written = () => mockPut.mock.calls[0]?.[1]

test.each([
  ['career_chat', 'yes'],
  ['online_presence', 'yes'],
  ['portfolio_foundations', 'yes'],
  ['project_club', 'yes'],
  ['react_interest', 'a-page-slug'],
  ['interested_in_lifetime_since', 1797800000],
])('saves %s for a new contact', async (key, value) => {
  const res = await submit({email: EMAIL, attributes: {[key]: value}})

  expect(res.status).toBe(200)
  expect(mockPut.mock.calls[0][0]).toBe(
    `https://track.customer.io/api/v1/customers/${GUID}`,
  )
  expect(written()).toEqual({[key]: value, email: EMAIL})
})

test('asks Rails as our bot', async () => {
  await submit({email: EMAIL, attributes: {career_chat: 'yes'}})
  expect(mockPost.mock.calls[0][2].headers).toEqual({
    Authorization: 'Bearer bot-token',
  })
})

test('never tells the caller the contact id, whatever happens', async () => {
  const body = {email: EMAIL, attributes: {career_chat: 'yes'}}
  const responses = [await submit(body)]
  expect(responses[0].body).toBe('{"ok":true}')

  mockPut.mockRejectedValueOnce(
    Object.assign(new Error(`no ${GUID}`), {response: {status: 500}}),
  )
  responses.push(await submit(body))
  expect(responses[1].status).toBe(502)

  for (const res of responses) {
    expect(res.body + res.headers).not.toContain(GUID)
    expect(res.headers.toLowerCase()).not.toContain('set-cookie')
  }
  const logged = JSON.stringify((logEvent as jest.Mock).mock.calls)
  for (const secret of [GUID, EMAIL, 'bot-token']) {
    expect(logged).not.toContain(secret)
  }
})

test.each([
  {unsubscribed: true},
  {unsubscribed: false},
  {unsubscribed_from_react: true},
  {unsubscribed_interest: true},
  {unsubscribed_interest: 'x'},
  {unsubscribed_from_react_interest: 'x'},
  {unsubscribed: 'x'},
  {career_chat: 'yes', unsubscribed: true},
  {email: 'other@example.com'},
  {id: 'other'},
  {pro: true},
  {learner_score: 5},
  {career_chat: {a: 1}},
  {react_interest: ''},
  {career_chat: 'yes', project_club: 'yes'},
  {},
])('refuses %j and writes nothing', async (attributes) => {
  expect((await submit({email: EMAIL, attributes})).status).toBe(400)
  expect(mockPost).not.toHaveBeenCalled()
  expect(mockPut).not.toHaveBeenCalled()
})

test.each(['not json', {}, {email: 'nope', attributes: {career_chat: 'yes'}}])(
  'refuses %j',
  async (body) => {
    expect((await submit(body)).status).toBe(400)
    expect(mockPost).not.toHaveBeenCalled()
  },
)

test("leaves an email that's already set alone", async () => {
  const body = {email: EMAIL, attributes: {career_chat: 'yes'}}

  mockCioGet.mockResolvedValueOnce({
    data: {customer: {attributes: {email: 'current@example.com'}}},
  })
  await submit(body)
  expect(written()).toEqual({career_chat: 'yes'})

  // Failed, or not the shape we expect: we don't know, so leave it alone.
  for (const lookup of [
    () => Promise.reject(new Error('timeout')),
    () => Promise.reject({response: {status: 500}}),
    () => Promise.resolve({data: {}}),
    () => Promise.resolve({data: null}),
    () => Promise.resolve({data: {customer: {}}}),
    () => Promise.resolve({data: {customer: {attributes: null}}}),
    () => Promise.resolve({data: {customer: {attributes: {email: 7}}}}),
  ]) {
    mockPut.mockClear()
    mockCioGet.mockImplementationOnce(lookup)
    await submit(body)
    expect(written()).toEqual({career_chat: 'yes'})
  }
})

test('fills in the email of someone Customer.io knows but has no email for', async () => {
  mockCioGet.mockResolvedValueOnce({data: {customer: {attributes: {}}}})
  await submit({email: EMAIL, attributes: {career_chat: 'yes'}})
  expect(written()).toEqual({career_chat: 'yes', email: EMAIL})
})

test.each([
  [{'sec-fetch-site': 'cross-site'}, 403],
  [{'sec-fetch-site': 'same-site'}, 403],
  [{'sec-fetch-site': 'none'}, 403],
  [{'sec-fetch-site': '', origin: 'https://evil.example'}, 403],
  [{'sec-fetch-site': ''}, 403],
  [{'sec-fetch-site': '', origin: 'https://egghead.io'}, 200],
  [{'content-type': 'text/plain'}, 415],
  [{'content-type': 'application/json; charset=utf-8'}, 200],
])('answers a request with %j with %i', async (headers, status) => {
  const res = await submit(
    {email: EMAIL, attributes: {career_chat: 'yes'}},
    headers as Record<string, string>,
  )
  expect(res.status).toBe(status)
  expect(mockPost).toHaveBeenCalledTimes(status === 200 ? 1 : 0)
})

test('limits each IP and everyone together, and still takes signups when the limiter is down', async () => {
  const body = {email: EMAIL, attributes: {career_chat: 'yes'}}

  mockLimit.mockResolvedValueOnce({success: false})
  const headers = {'x-real-ip': '192.0.2.1', 'x-forwarded-for': '203.0.113.9'}
  expect((await submit(body, headers)).status).toBe(429)
  expect(mockLimit.mock.calls).toEqual([['192.0.2.1']])
  expect(mockPost).not.toHaveBeenCalled()

  mockLimit
    .mockResolvedValueOnce({success: true})
    .mockResolvedValueOnce({success: false})
  expect((await submit(body, headers)).status).toBe(429)
  expect(mockLimit).toHaveBeenLastCalledWith('all')
  expect(mockPost).not.toHaveBeenCalled()

  mockLimit.mockRejectedValueOnce(new Error('down'))
  expect((await submit(body)).status).toBe(200)
})

test('refuses when Rails gives no contact, or we have no token', async () => {
  const body = {email: EMAIL, attributes: {career_chat: 'yes'}}

  mockPost.mockResolvedValueOnce({data: {}})
  expect((await submit(body)).status).toBe(502)

  delete process.env.EGGHEAD_SUPPORT_BOT_TOKEN
  expect((await submit(body)).status).toBe(500)
  expect(mockPut).not.toHaveBeenCalled()
})
