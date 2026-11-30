/** @jest-environment node */
import {NextRequest} from 'next/server'
import {Ratelimit} from '@upstash/ratelimit'
import {ACCESS_TOKEN_KEY} from '@/config'
import {inngest} from '@/inngest/inngest.server'
import {loadCurrentUser} from '@/lib/users'
import {logEvent} from '@/utils/structured-log'
import {POST} from '../route'

jest.mock('@/inngest/inngest.server', () => ({inngest: {send: jest.fn()}}))
jest.mock('@/lib/users', () => ({loadCurrentUser: jest.fn()}))
jest.mock('@/utils/structured-log', () => ({logEvent: jest.fn()}))
jest.mock('@upstash/ratelimit', () => ({
  Ratelimit: Object.assign(jest.fn(), {slidingWindow: jest.fn()}),
}))

const send = jest.mocked(inngest.send)
const loadViewer = jest.mocked(loadCurrentUser)
const limit = jest.fn()
Object.assign(Ratelimit.prototype, {limit})

const feedback = {
  site: 'egghead-next',
  category: 'general',
  emotion: ':unicorn_face:',
  comment: 'Thanks!',
  url: 'https://egghead.io/',
  user: {name: 'Someone else', email: 'other@example.com'},
}
const auth = {authorization: 'Bearer viewer-token'}

function submit(headers: Record<string, string> = {}, body = {feedback}) {
  return POST(
    new NextRequest('https://egghead.io/api/feedback', {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
    }),
  )
}

beforeEach(() => {
  jest.clearAllMocks()
  loadViewer.mockResolvedValue({id: 12, email: 'viewer@example.com'})
  limit.mockReset().mockResolvedValue({success: true, reset: Date.now() + 1000})
})

it('rejects requests without a token without queuing notifications', async () => {
  expect((await submit()).status).toBe(401)
  expect(loadViewer).not.toHaveBeenCalled()
  expect(send).not.toHaveBeenCalled()
})

it('uses only the authenticated viewer in notifications for the signed-in form', async () => {
  expect((await submit(auth)).status).toBe(200)
  expect(loadViewer).toHaveBeenCalledWith('viewer-token')
  expect(send).toHaveBeenCalledWith(
    expect.objectContaining({
      name: 'email/feedback.authenticated',
      data: expect.objectContaining({
        replyTo: 'viewer@example.com',
        subject: 'Feedback about egghead-next from viewer@example.com',
      }),
    }),
  )
  expect(send).toHaveBeenCalledWith(
    expect.objectContaining({
      name: 'slack/message',
      data: expect.objectContaining({
        message: expect.stringContaining('viewer@example.com'),
      }),
    }),
  )
  expect(JSON.stringify(send.mock.calls)).not.toContain('other@example.com')
})

it('accepts the access-token cookie and emoji-only feedback', async () => {
  expect(
    (
      await submit(
        {cookie: `${ACCESS_TOKEN_KEY}=cookie-token`},
        {
          feedback: {...feedback, comment: ''},
        },
      )
    ).status,
  ).toBe(200)
  expect(loadViewer).toHaveBeenCalledWith('cookie-token')
})

it('rejects a token that does not resolve to a viewer', async () => {
  loadViewer.mockResolvedValueOnce(null)
  expect((await submit(auth)).status).toBe(401)
  expect(send).not.toHaveBeenCalled()
})

it('rejects an expired token when the viewer lookup throws', async () => {
  loadViewer.mockRejectedValueOnce(new Error('expired token'))
  expect((await submit(auth)).status).toBe(401)
  expect(limit).not.toHaveBeenCalled()
  expect(send).not.toHaveBeenCalled()
})

it.each(['kv_error', 'timeout'])(
  'only authenticated submissions fail open when the limiter reports %s',
  async (reason) => {
    if (reason === 'kv_error') limit.mockRejectedValue(new Error('KV down'))
    else limit.mockResolvedValue({success: true, reason: 'timeout'})

    expect((await submit()).status).toBe(401)
    expect(limit).not.toHaveBeenCalled()
    expect(send).not.toHaveBeenCalled()
    expect(logEvent).not.toHaveBeenCalledWith(
      'warn',
      'feedback.rate_limit_unavailable',
      expect.anything(),
    )

    expect((await submit(auth)).status).toBe(200)
    expect(limit).toHaveBeenCalledWith('12')
    expect(send.mock.calls.map(([event]) => event)).toEqual([
      expect.objectContaining({name: 'slack/message'}),
      expect.objectContaining({name: 'email/feedback.authenticated'}),
    ])
    expect(logEvent).toHaveBeenCalledWith(
      'warn',
      'feedback.rate_limit_unavailable',
      {reason},
    )
  },
)

it('rejects an oversized comment without queuing notifications', async () => {
  expect(
    (await submit(auth, {feedback: {...feedback, comment: 'a'.repeat(5001)}}))
      .status,
  ).toBe(400)
  expect(send).not.toHaveBeenCalled()
})

it.each([
  {site: 'other-site'},
  {url: 'https://example.com/lesson'},
  {url: 'http://egghead.io/lesson'},
  {url: 'https://egghead.io.example.com/lesson'},
  {url: 'not a URL'},
])(
  'rejects feedback outside the allowed site and origin: %j',
  async (fields) => {
    expect(
      (await submit(auth, {feedback: {...feedback, ...fields}})).status,
    ).toBe(400)
    expect(send).not.toHaveBeenCalled()
  },
)

it('escapes Slack text', async () => {
  expect(
    (await submit(auth, {feedback: {...feedback, comment: 'a & b < c > d'}}))
      .status,
  ).toBe(200)
  expect(JSON.stringify(send.mock.calls[0])).toContain(
    'a &amp; b &lt; c &gt; d',
  )
})

it('enforces the same rate limit for different tokens of the same viewer', async () => {
  expect((await submit(auth)).status).toBe(200)
  send.mockClear()
  limit.mockResolvedValueOnce({success: false, reset: Date.now() + 1000})
  expect((await submit({authorization: 'Bearer another-token'})).status).toBe(
    429,
  )
  expect(limit.mock.calls).toEqual([['12'], ['12']])
  expect(send).not.toHaveBeenCalled()
})
