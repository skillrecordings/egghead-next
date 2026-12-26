import {customerIoInterest} from '@/inngest/functions/customer-io-interest'
import {identifyCustomerIo} from '@/inngest/functions/identify-customer-io'
import {logEvent} from '@/utils/structured-log'

const mockPost = jest.fn()
const mockIdentify = jest.fn()
const mockCioGet = jest.fn()
const mockAttributes = jest.fn()

jest.mock('axios', () => {
  const axios = {
    create: () => ({get: (...args: unknown[]) => mockCioGet(...args)}),
    post: (...args: unknown[]) => mockPost(...args),
  }
  return {__esModule: true, default: axios, ...axios}
})
jest.mock('@/inngest/inngest.server', () => ({
  inngest: {
    createFunction: (_config: unknown, _trigger: unknown, handler: unknown) =>
      handler,
  },
}))
jest.mock('@/lib/customer-io', () => ({
  getAttributes: (...args: unknown[]) => mockAttributes(...args),
}))
jest.mock('customerio-node', () => ({
  RegionUS: 'us',
  TrackClient: class {
    identify = (...args: unknown[]) => mockIdentify(...args)
  },
}))
jest.mock('@/utils/structured-log', () => ({logEvent: jest.fn()}))

const EMAIL = 'a@example.com'
const ID = 'contact-1'
const env = {...process.env}

/** What Inngest does: it tries a step a few times, and keeps its last error. */
let steps: {name: string; result?: unknown; error?: any}[]
const step = {
  run: async (name: string, task: () => unknown) => {
    for (let attempt = 1; ; attempt++) {
      try {
        const result = await task()
        steps.push({name, result})
        return result
      } catch (error) {
        if (attempt < 4) continue
        steps.push({name, error})
        throw error
      }
    }
  },
  sleep: async (name: string) => void steps.push({name}),
}

const newsletter = () =>
  (identifyCustomerIo as any)({
    // Old events can still carry a visitor's token.
    event: {
      data: {email: EMAIL, selectedInterests: {react: 1}, userToken: 'old'},
    },
    step,
  })
const interest = () =>
  (customerIoInterest as any)({
    event: {data: {email: EMAIL, attributes: {career_chat: 'yes'}}},
    step,
  })

const rails = (marketing?: string, contact_id: string | null = ID) => ({
  data: {email: EMAIL, contact_id, marketing},
})
const noProfile = () => {
  mockAttributes.mockResolvedValue(null)
  mockCioGet.mockRejectedValue({response: {status: 404}})
}
const hasProfile = (attributes: Record<string, unknown>) => {
  mockAttributes.mockResolvedValue({attributes})
  mockCioGet.mockResolvedValue({data: {customer: {attributes}}})
}
const asked = () => mockPost.mock.calls.length
const MARK = {unsubscribed: true, _update: true}

beforeEach(() => {
  for (const mock of [mockPost, mockIdentify, mockCioGet, mockAttributes])
    mock.mockReset()
  ;(logEvent as jest.Mock).mockClear()
  process.env.EGGHEAD_SUPPORT_BOT_TOKEN = 'bot-token'
  steps = []
  mockPost.mockResolvedValue(rails('subscribed'))
  mockIdentify.mockResolvedValue({})
  noProfile()
})
afterAll(() => {
  process.env = env
})

describe.each([
  {form: 'newsletter', signUp: newsletter, profile: EMAIL},
  {form: 'interest', signUp: interest, profile: ID},
])('the $form form', ({form, signUp, profile}) => {
  test('asks Rails as our bot', async () => {
    await signUp()
    expect(mockPost.mock.calls[0][1]).toMatchObject({email: EMAIL})
    expect(mockPost.mock.calls[0][2].headers).toEqual({
      Authorization: 'Bearer bot-token',
    })
  })

  test('marks somebody who opted out when it makes their profile', async () => {
    mockPost.mockResolvedValue(rails('opted_out'))
    await signUp()

    expect(mockIdentify.mock.calls).toEqual([
      [profile, expect.objectContaining({email: EMAIL, unsubscribed: true})],
    ])
    expect(asked()).toBe(1)
  })

  // Customer.io's own pages can take the mark away, and that isn't a yes.
  test('marks them again on a profile they already have', async () => {
    mockPost.mockResolvedValue(rails('opted_out'))
    hasProfile({email: EMAIL})
    await signUp()

    expect(mockIdentify.mock.calls).toEqual([
      [ID, expect.objectContaining({unsubscribed: true})],
    ])
  })

  test.each([rails('blocked'), rails('deleted', null), rails(undefined, null)])(
    'saves nothing when we have nobody to write to: %j',
    async (answer) => {
      mockPost.mockResolvedValue(answer)
      await signUp()
      hasProfile({email: EMAIL})
      await signUp()

      // Only a mark, and only for a profile that's there.
      expect(mockIdentify.mock.calls).toEqual([
        [EMAIL, MARK],
        [EMAIL, MARK],
      ])
      expect(asked()).toBe(2)
    },
  )

  // Only the answer to the first write was lost.
  test('marks a profile that an earlier try made for somebody who is blocked now', async () => {
    mockPost
      .mockResolvedValueOnce(rails('subscribed'))
      .mockResolvedValue(rails('blocked'))
    mockIdentify.mockRejectedValueOnce({statusCode: 504})
    await signUp()

    expect(mockIdentify.mock.calls).toEqual([
      [profile, expect.not.objectContaining({unsubscribed: true})],
      [EMAIL, MARK],
    ])
  })

  test('looks again after it made a profile', async () => {
    await signUp()

    expect(steps.map(({name}) => name)).toEqual([
      'save_signup',
      'wait_for_the_profile',
      'look_again',
    ])
    expect(mockIdentify).toHaveBeenCalledTimes(1)
    expect(mockIdentify.mock.calls[0][1]).not.toHaveProperty('unsubscribed')
  })

  // Rails marks a profile that's there. While we were making this one, it wasn't.
  test.each([
    {second: rails('opted_out'), marked: [ID, EMAIL]},
    {second: rails('blocked'), marked: [EMAIL]},
    {second: rails('deleted', null), marked: [EMAIL]},
  ])(
    'marks them after all when the second look says no: %j',
    async ({second, marked}) => {
      mockPost
        .mockResolvedValueOnce(rails('subscribed'))
        .mockResolvedValue(second)
      await signUp()

      expect(mockIdentify.mock.calls.slice(1)).toEqual(
        marked.map((profile) => [profile, MARK]),
      )
    },
  )

  test('marks by email also when the mark by id fails', async () => {
    mockPost
      .mockResolvedValueOnce(rails('subscribed'))
      .mockResolvedValue(rails('opted_out'))
    mockIdentify
      .mockResolvedValueOnce({})
      .mockImplementation((profile) =>
        profile === ID ? Promise.reject({statusCode: 500}) : {},
      )

    await expect(signUp()).rejects.toThrow('Customer.io answered 500')
    expect(mockIdentify.mock.calls.slice(1)).toContainEqual([EMAIL, MARK])
  })

  test('leaves somebody alone who says yes before a mark is tried again', async () => {
    mockPost
      .mockResolvedValueOnce(rails('subscribed'))
      .mockResolvedValueOnce(rails('opted_out'))
      .mockResolvedValue(rails('subscribed'))
    mockIdentify
      .mockResolvedValueOnce({})
      .mockRejectedValueOnce({statusCode: 500})
      .mockRejectedValueOnce({statusCode: 500})
    await signUp()

    expect(asked()).toBe(3)
    expect(mockIdentify).toHaveBeenCalledTimes(3)
  })

  // Whoever can read our runs at Inngest could change their email settings with the id.
  test('leaves no id or email in what a step returns', async () => {
    mockPost
      .mockResolvedValueOnce(rails('subscribed'))
      .mockResolvedValue(rails('opted_out'))
    await signUp()

    expect(steps).toHaveLength(3)
    const results = JSON.stringify(steps)
    expect(results).not.toContain(ID)
    expect(results).not.toContain(EMAIL)
  })

  test('needs no second look for a profile that was there', async () => {
    hasProfile({email: EMAIL})
    await signUp()
    expect(asked()).toBe(1)
  })

  // Rails can be a version behind. Then a second question can only do harm.
  test('works as before when Rails does not say', async () => {
    mockPost
      .mockResolvedValueOnce(rails(undefined))
      .mockRejectedValue(new Error('503'))
    await signUp()

    expect(asked()).toBe(1)
    expect(mockIdentify).toHaveBeenCalledTimes(1)
    expect(mockIdentify.mock.calls[0][1]).not.toHaveProperty('unsubscribed')
  })

  test('asks Rails again on every new try', async () => {
    mockPost
      .mockResolvedValueOnce(rails('subscribed'))
      .mockResolvedValue(rails('opted_out'))
    mockIdentify.mockRejectedValueOnce({statusCode: 500})
    await signUp()

    expect(asked()).toBe(2)
    expect(mockIdentify.mock.calls[1]).toEqual([
      profile,
      expect.objectContaining({unsubscribed: true}),
    ])
  })

  describe('when no try works', () => {
    // It can have landed, with only the answer lost.
    beforeEach(() => {
      for (let i = 0; i < 4; i++)
        mockIdentify.mockRejectedValueOnce({statusCode: 504})
    })

    test('looks again anyway, and marks only a profile that is there', async () => {
      for (let i = 0; i < 4; i++)
        mockPost.mockResolvedValueOnce(rails('subscribed'))
      mockPost.mockResolvedValue(rails('opted_out'))

      await expect(signUp()).rejects.toThrow(`${form} signup was not saved`)
      expect(mockIdentify.mock.calls.slice(4)).toEqual([
        [ID, MARK],
        [EMAIL, MARK],
      ])
    })

    test('marks by email when Rails gives no contact any more', async () => {
      for (let i = 0; i < 4; i++)
        mockPost.mockResolvedValueOnce(rails('subscribed'))
      mockPost.mockResolvedValue(rails('deleted', null))

      await expect(signUp()).rejects.toThrow('not saved')
      expect(mockIdentify.mock.calls.slice(4)).toEqual([[EMAIL, MARK]])
    })

    test('marks nobody who said yes, and says that it failed', async () => {
      await expect(signUp()).rejects.toThrow('not saved')
      expect(mockIdentify).toHaveBeenCalledTimes(4)
      expect(logEvent).not.toHaveBeenCalled()
    })
  })

  test("doesn't hide it when it could not look again", async () => {
    mockPost
      .mockResolvedValueOnce(rails('subscribed'))
      .mockRejectedValue({response: {status: 503}})
    await expect(signUp()).rejects.toThrow('Rails answered 503')
  })

  // Inngest keeps the errors of its steps, and our log keeps the rest.
  test('keeps the token, the email and the id out of errors and the log', async () => {
    const leaky = Object.assign(new Error(`${EMAIL} ${ID} bot-token`), {
      config: {headers: 'bot-token', data: EMAIL},
      statusCode: 500,
      response: {status: 500, data: ID},
    })
    mockIdentify.mockRejectedValue(leaky)
    await expect(signUp()).rejects.toThrow()
    mockPost.mockRejectedValue(leaky)
    const last = await signUp().catch((error: unknown) => error)

    const errors = [...steps.flatMap(({error}) => error ?? []), last]
    expect(errors.length).toBeGreaterThan(2)
    const kept = errors.map((error) => [
      error.message,
      JSON.stringify({...error}),
      String(error.cause),
    ])
    const text = JSON.stringify([kept, (logEvent as jest.Mock).mock.calls])
    for (const secret of [EMAIL, ID, 'bot-token'])
      expect(text).not.toContain(secret)
  })
})

describe('what the newsletter form writes', () => {
  test('for somebody new', async () => {
    await newsletter()
    expect(mockIdentify.mock.calls[0][1]).toEqual({
      email: EMAIL,
      id: ID,
      react: 1,
      pro: false,
      created_at: expect.any(Number),
      signed_up_for_newsletter: expect.any(Number),
    })
  })

  test('only what somebody we know has not said yet', async () => {
    hasProfile({email: EMAIL, signed_up_for_newsletter: 5})
    await newsletter()
    hasProfile({email: EMAIL, react: 7})
    await newsletter()

    expect(mockIdentify.mock.calls).toEqual([
      [ID, {react: 1}],
      [ID, {signed_up_for_newsletter: expect.any(Number)}],
    ])
  })
})

describe('what the interest form writes', () => {
  test.each([
    ['nobody there', () => noProfile(), true],
    ['nobody with an email', () => hasProfile({}), true],
    ['another email', () => hasProfile({email: 'b@example.com'}), false],
    // We don't know, so leave it alone.
    ['no answer', () => mockCioGet.mockRejectedValue(new Error()), false],
    ['nothing in it', () => mockCioGet.mockResolvedValue({data: null}), false],
    ['an odd email', () => hasProfile({email: 7}), false],
  ])(
    'fills in the email only when there is none: %s',
    async (_, given, fills) => {
      given()
      await interest()
      expect(mockIdentify.mock.calls[0]).toEqual([
        ID,
        {career_chat: 'yes', ...(fills && {email: EMAIL})},
      ])
    },
  )

  test('looks again when it could not see whether there was one', async () => {
    mockCioGet.mockRejectedValue(new Error('timeout'))
    await interest()
    expect(asked()).toBe(2)
  })
})
