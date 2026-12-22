import handler from '@/pages/api/newsletter/subscribe'
import {customerIORouter} from '@/server/routers/customer-io'

const mockSend = jest.fn()
jest.mock('@/inngest/inngest.server', () => ({
  inngest: {send: (...args: unknown[]) => mockSend(...args)},
}))
jest.mock('@/lib/logging', () => ({
  withPagesApiLogging: (handler: unknown) => handler,
}))
jest.mock('@/utils/structured-log', () => ({logEvent: jest.fn()}))

const EMAIL = 'someone@example.com'
const botToken = process.env.EGGHEAD_SUPPORT_BOT_TOKEN

beforeEach(() => {
  mockSend.mockReset().mockResolvedValue({ids: []})
  process.env.EGGHEAD_SUPPORT_BOT_TOKEN = 'bot-token'
})
afterAll(() => {
  if (botToken === undefined) delete process.env.EGGHEAD_SUPPORT_BOT_TOKEN
  else process.env.EGGHEAD_SUPPORT_BOT_TOKEN = botToken
})

const subscribe = async () => {
  const res: any = {}
  res.status = jest.fn(() => res)
  res.json = jest.fn(() => res)
  await (handler as any)({method: 'POST', body: {email: EMAIL}}, res)
  return res.status.mock.calls[0][0]
}

const identify = (userToken?: string) =>
  customerIORouter
    .createCaller({userToken} as any)
    .identify({email: EMAIL, selectedInterests: {}})

// Inngest keeps event data, so a token in it outlives the request.
const expectNoToken = () => {
  expect(mockSend).toHaveBeenCalledTimes(1)
  const [event] = mockSend.mock.calls[0]
  expect(event.data.email).toBe(EMAIL)
  expect(JSON.stringify(event)).not.toMatch(/token/i)
}

test('the newsletter signup sends no token to Inngest', async () => {
  expect(await subscribe()).toBe(200)
  expectNoToken()
})

test.each([undefined, 'visitor-token'])(
  'the interest forms send no token to Inngest (visitor token: %s)',
  async (userToken) => {
    await identify(userToken)
    expectNoToken()
  },
)

test('neither takes a signup it cannot finish', async () => {
  delete process.env.EGGHEAD_SUPPORT_BOT_TOKEN

  expect(await subscribe()).toBe(500)
  await expect(identify('visitor-token')).rejects.toThrow('not configured')
  expect(mockSend).not.toHaveBeenCalled()
})
