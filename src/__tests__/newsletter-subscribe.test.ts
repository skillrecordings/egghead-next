import handler from '@/pages/api/newsletter/subscribe'
import {customerIORouter} from '@/server/routers/customer-io'

/**
 * Anyone can type anyone's email into the signup form, so its answer mustn't
 * depend on that person. Both routes answer before anything asks Rails, and
 * what Rails says stays in the Inngest function.
 */

const mockSend = jest.fn()
const mockAskRails = jest.fn()

jest.mock('@/inngest/inngest.server', () => ({
  inngest: {send: (...args: unknown[]) => mockSend(...args)},
}))
jest.mock('@/utils/request-contact', () => ({
  requestContact: (...args: unknown[]) => mockAskRails(...args),
}))
jest.mock('@/lib/logging', () => ({
  withPagesApiLogging: (handler: unknown) => handler,
}))

const env = {...process.env}

beforeEach(() => {
  jest.clearAllMocks()
  process.env.EGGHEAD_SUPPORT_BOT_TOKEN = 'bot-token'
  // Even if Inngest's reply held something, it isn't passed on.
  mockSend.mockResolvedValue({marketing: 'opted_out'})
})
afterAll(() => {
  process.env = env
})

const EMAIL = 'visitor@example.com'

test('the newsletter route answers without knowing if they opted out', async () => {
  const lines = (['log', 'warn', 'error'] as const).map((level) =>
    jest.spyOn(console, level).mockImplementation(() => {}),
  )
  const res: any = {}
  res.status = jest.fn(() => res)
  res.json = jest.fn(() => res)
  await (handler as any)(
    {method: 'POST', body: {email: EMAIL}, headers: {}},
    res,
  )

  expect(res.status).toHaveBeenCalledWith(200)
  expect(Object.keys(res.json.mock.calls[0][0]).sort()).toEqual([
    'email',
    'message',
    'success',
    'timestamp',
  ])
  expect(mockSend).toHaveBeenCalledTimes(1)
  expect(mockAskRails).not.toHaveBeenCalled()
  const logged = lines.flatMap((line) => line.mock.calls)
  expect(logged.length).toBeGreaterThan(0)
  expect(JSON.stringify(logged)).not.toContain(EMAIL)
  jest.restoreAllMocks()
})

test('the signup form does too', async () => {
  const answer = await customerIORouter
    .createCaller({} as any)
    .identify({email: EMAIL, selectedInterests: {}})

  expect(answer).toEqual({email: EMAIL, selectedInterests: {}})
  expect(mockSend).toHaveBeenCalledTimes(1)
  expect(mockAskRails).not.toHaveBeenCalled()
})
