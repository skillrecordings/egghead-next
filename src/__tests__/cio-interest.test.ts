/**
 * @jest-environment node
 */
import {NextRequest} from 'next/server'
import {POST} from '@/app/api/cio/interest/route'
import {logEvent} from '@/utils/structured-log'

const mockSend = jest.fn()
const mockLimit = jest.fn()

jest.mock('@/inngest/inngest.server', () => ({
  inngest: {send: (...args: unknown[]) => mockSend(...args)},
}))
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
jest.mock('@/utils/structured-log', () => ({logEvent: jest.fn()}))
// Anyone can type anyone's email, so the answer mustn't depend on the person,
// and neither must the time it takes: the route asks nobody about them.
jest.mock('axios', () => {
  throw new Error('The route must not ask anybody')
})

const EMAIL = 'visitor@example.com'
const BODY = {email: EMAIL, attributes: {career_chat: 'yes'}}
const env = {...process.env}

beforeEach(() => {
  jest.clearAllMocks()
  process.env.EGGHEAD_SUPPORT_BOT_TOKEN = 'bot-token'
  mockSend.mockReset().mockResolvedValue({ids: ['event-1']})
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

test.each([
  ['career_chat', 'yes'],
  ['online_presence', 'yes'],
  ['portfolio_foundations', 'yes'],
  ['project_club', 'yes'],
  ['react_interest', 'a-page-slug'],
  ['interested_in_lifetime_since', 1797800000],
])('hands %s to the job', async (key, value) => {
  const res = await submit({email: EMAIL, attributes: {[key]: value}})

  expect(res).toMatchObject({status: 200, body: '{"ok":true}'})
  // Nothing else, and above all no token: Inngest keeps event data.
  expect(mockSend.mock.calls).toEqual([
    [
      {
        name: 'customer.io/interest',
        data: {email: EMAIL, attributes: {[key]: value}},
      },
    ],
  ])
})

test('says so when the job did not get it, and logs no email', async () => {
  expect((await submit(BODY)).status).toBe(200)
  mockSend.mockRejectedValue(new Error(`no ${EMAIL}`))
  const res = await submit(BODY)

  expect(res).toMatchObject({status: 502, body: '{"ok":false}'})
  expect(JSON.stringify((logEvent as jest.Mock).mock.calls)).not.toContain(
    EMAIL,
  )
})

test('takes no signup that the job cannot finish', async () => {
  delete process.env.EGGHEAD_SUPPORT_BOT_TOKEN
  expect((await submit(BODY)).status).toBe(500)
  expect(mockSend).not.toHaveBeenCalled()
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
])('refuses %j and sends nothing', async (attributes) => {
  expect((await submit({email: EMAIL, attributes})).status).toBe(400)
  expect(mockSend).not.toHaveBeenCalled()
})

test.each(['not json', {}, {email: 'nope', attributes: {career_chat: 'yes'}}])(
  'refuses %j',
  async (body) => {
    expect((await submit(body)).status).toBe(400)
    expect(mockSend).not.toHaveBeenCalled()
  },
)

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
  expect(mockSend.mock.calls.length > 0).toBe(status === 200)
})

test('limits each IP and everyone together, and still takes signups when the limiter is down', async () => {
  const body = {email: EMAIL, attributes: {career_chat: 'yes'}}

  mockLimit.mockResolvedValueOnce({success: false})
  const headers = {'x-real-ip': '192.0.2.1', 'x-forwarded-for': '203.0.113.9'}
  expect((await submit(body, headers)).status).toBe(429)
  expect(mockLimit.mock.calls).toEqual([['192.0.2.1']])
  expect(mockSend).not.toHaveBeenCalled()

  mockLimit
    .mockResolvedValueOnce({success: true})
    .mockResolvedValueOnce({success: false})
  expect((await submit(body, headers)).status).toBe(429)
  expect(mockLimit).toHaveBeenLastCalledWith('all')
  expect(mockSend).not.toHaveBeenCalled()

  mockLimit.mockRejectedValueOnce(new Error('down'))
  expect((await submit(body)).status).toBe(200)
})
