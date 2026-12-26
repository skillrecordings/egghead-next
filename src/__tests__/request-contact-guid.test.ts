import {identifyCustomerIo} from '@/inngest/functions/identify-customer-io'
import {requestContactGuid} from '@/utils/request-contact-guid'

const mockPost = jest.fn()
const mockIdentify = jest.fn()

jest.mock('axios', () => ({
  __esModule: true,
  default: {
    create: () => ({}), // our sign-in code makes one when it loads
    post: (...args: unknown[]) => mockPost(...args),
  },
}))
jest.mock('@/inngest/inngest.server', () => ({
  inngest: {
    createFunction: (_config: unknown, _trigger: unknown, handler: unknown) =>
      handler,
  },
}))
jest.mock('@/lib/customer-io', () => ({
  getAttributes: async () => ({attributes: {}}),
}))
jest.mock('customerio-node', () => ({
  RegionUS: 'us',
  TrackClient: class {
    identify = (...args: unknown[]) => mockIdentify(...args)
  },
}))

const botToken = process.env.EGGHEAD_SUPPORT_BOT_TOKEN

beforeEach(() => {
  jest.clearAllMocks()
  process.env.EGGHEAD_SUPPORT_BOT_TOKEN = 'bot-token'
  mockPost.mockResolvedValue({data: {contact_id: 'contact-1'}})
})

afterAll(() => {
  if (botToken === undefined) delete process.env.EGGHEAD_SUPPORT_BOT_TOKEN
  else process.env.EGGHEAD_SUPPORT_BOT_TOKEN = botToken
})

const config = () => mockPost.mock.calls[0][2]

test('sends no Authorization header without a token', async () => {
  await expect(requestContactGuid('a@example.com')).resolves.toEqual({
    contact_id: 'contact-1',
  })
  expect(mockPost.mock.calls[0][1]).toMatchObject({email: 'a@example.com'})
  expect(config()).toEqual({timeout: 5000})
})

// Events sent before this stopped carrying a token can still be waiting to run.
test.each([undefined, 'visitor-token', 'bot-token'])(
  'the Inngest function asks as our bot when the event carries %s',
  async (userToken) => {
    const run = identifyCustomerIo as unknown as (args: unknown) => Promise<any>
    await run({
      event: {
        data: {email: 'a@example.com', selectedInterests: {}, userToken},
      },
      step: {
        run: (_name: string, task: () => unknown) => task(),
        sleep: async () => undefined,
      },
    })

    expect(mockPost).toHaveBeenCalledTimes(1)
    expect(config()).toMatchObject({
      headers: {Authorization: 'Bearer bot-token'},
    })
    expect(mockIdentify).toHaveBeenCalledWith('contact-1', expect.anything())
  },
)
