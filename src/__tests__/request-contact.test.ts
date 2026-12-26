import {requestContact} from '@/utils/request-contact'

const mockPost = jest.fn()

jest.mock('axios', () => ({
  __esModule: true,
  default: {
    create: () => ({}), // our sign-in code makes one when it loads
    post: (...args: unknown[]) => mockPost(...args),
  },
}))
beforeEach(() => {
  mockPost.mockReset().mockResolvedValue({data: {contact_id: 'contact-1'}})
})

const config = () => mockPost.mock.calls[0][2]

test('sends no Authorization header without a token', async () => {
  await expect(requestContact('a@example.com')).resolves.toEqual({
    contactId: 'contact-1',
    saidNo: false,
    railsKnows: false,
  })
  expect(mockPost.mock.calls[0][1]).toMatchObject({email: 'a@example.com'})
  expect(config()).toEqual({timeout: 5000})
})

test('says only how it failed', async () => {
  mockPost.mockRejectedValueOnce(
    Object.assign(new Error('a@example.com'), {
      response: {status: 429},
      config: {headers: 'bot-token'},
    }),
  )
  const error = await requestContact('a@example.com', 'bot-token').catch(
    (error) => error,
  )
  expect(error).toEqual(new Error('Rails answered 429'))
  expect([{...error}, error.cause]).toEqual([{}, undefined])

  mockPost.mockRejectedValueOnce(new Error('timeout'))
  await expect(requestContact('a@example.com')).rejects.toThrow(
    'Rails answered nothing',
  )
})

describe('what Rails says about our marketing emails', () => {
  const ask = (data: Record<string, unknown>) => {
    mockPost.mockResolvedValue({data: {contact_id: 'contact-1', ...data}})
    return requestContact('a@example.com')
  }

  // Rails can be a version behind, and then it doesn't say.
  test.each([[{}], [{marketing: 'subscribed'}]])(
    'is a yes: %j',
    async (data) => {
      expect(await ask(data)).toEqual({
        contactId: 'contact-1',
        saidNo: false,
        railsKnows: 'marketing' in data,
      })
    },
  )

  test.each(['opted_out', 'something new', '', null])(
    'is a no: %p',
    async (marketing) => {
      expect(await ask({marketing})).toEqual({
        contactId: 'contact-1',
        saidNo: true,
        railsKnows: true,
      })
    },
  )

  test.each([
    {marketing: 'blocked'},
    {marketing: 'deleted'},
    {marketing: 'blocked', contact_id: null},
    {marketing: 'subscribed', contact_id: null},
    {contact_id: null},
  ])('leaves nobody to make a profile for: %j', async (data) => {
    expect(await ask(data)).toEqual({contactId: null, saidNo: true})
  })

  test.each([undefined, '', '..', 5])(
    'is an error when the id cannot be one: %p',
    async (contact_id) => {
      await expect(ask({contact_id})).rejects.toThrow('no contact id')
    },
  )
})
