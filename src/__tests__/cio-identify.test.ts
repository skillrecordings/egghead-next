import handler from '@/pages/api/cio/identify/[id]'
import {ACCESS_TOKEN_KEY} from '@/utils/auth'
import {logEvent} from '@/utils/structured-log'

const mockPut = jest.fn()
const mockCioGet = jest.fn()
const mockEggGet = jest.fn()

jest.mock('axios', () => {
  const create = jest.fn((config: {baseURL?: string}) =>
    String(config?.baseURL).includes('customer.io')
      ? {get: (...args: unknown[]) => mockCioGet(...args)}
      : {get: (...args: unknown[]) => mockEggGet(...args)},
  )
  const axios = {
    create,
    put: (...args: unknown[]) => mockPut(...args),
  }
  return {__esModule: true, default: axios, ...axios}
})
jest.mock('@/lib/logging', () => ({
  withPagesApiLogging: (handler: unknown) => handler,
}))
jest.mock('@/utils/honeycomb-tracer', () => () => ({}))
jest.mock('@/utils/tracing-js/dist/src', () => ({setupHttpTracing: jest.fn()}))
jest.mock('@/lib/customer-io', () => ({
  ENCODED_CUSTOMER_IO_TRACKING_API_CREDENTIALS: 'test-credentials',
}))
jest.mock('@/inngest/inngest.server', () => ({inngest: {}}))
jest.mock('@/inngest/events/send-slack-message', () => ({
  SEND_SLACK_MESSAGE_EVENT: 'test/slack',
}))
jest.mock('@/utils/cio/report-cio-api-error', () => ({
  reportCioApiError: jest.fn(),
}))
jest.mock('@/utils/structured-log', () => ({logEvent: jest.fn()}))

const mockedLogEvent = logEvent as jest.MockedFunction<typeof logEvent>

async function call(
  id: unknown,
  body: unknown = {},
  {method = 'POST', cookie}: {method?: string; cookie?: string} = {},
) {
  const res: any = {statusCode: 200, headers: {}}
  res.status = jest.fn((code: number) => {
    res.statusCode = code
    return res
  })
  res.json = jest.fn((payload: unknown) => {
    res.body = payload
    return res
  })
  res.end = jest.fn(() => res)
  res.setHeader = jest.fn((name: string, value: string) => {
    res.headers[name] = value
  })
  await (handler as any)(
    {method, query: {id}, body, headers: cookie ? {cookie} : {}} as any,
    res,
  )
  return res
}

function cioHasEmail(email: string) {
  mockCioGet.mockResolvedValue({
    data: {customer: {id: 'someone-id', attributes: {email}}},
  })
}

function putBody() {
  expect(mockPut).toHaveBeenCalledTimes(1)
  return mockPut.mock.calls[0][1]
}

function loggedEvents(event: string) {
  return mockedLogEvent.mock.calls.filter(([, name]) => name === event)
}

describe('/api/cio/identify/[id]', () => {
  const originalKey = process.env.CUSTOMER_IO_APPLICATION_API_KEY

  beforeEach(() => {
    jest.clearAllMocks()
    process.env.CUSTOMER_IO_APPLICATION_API_KEY = 'test-app-key'
    mockPut.mockResolvedValue({})
    cioHasEmail('owner@example.com')
    mockEggGet.mockRejectedValue(new Error('no token'))
  })

  afterAll(() => {
    process.env.CUSTOMER_IO_APPLICATION_API_KEY = originalKey
  })

  test('cookie-only unsubscribe writes and returns only the id', async () => {
    const res = await call('someone-id', {unsubscribed: true})

    expect(res.statusCode).toBe(200)
    expect(res.body).toEqual({id: 'someone-id'})
    expect(mockPut).toHaveBeenCalledWith(
      'https://track.customer.io/api/v1/customers/someone-id',
      {unsubscribed: true, _update: true},
      expect.any(Object),
    )
    expect(mockCioGet).not.toHaveBeenCalled()
    expect(res.headers['Set-Cookie']).toContain('cio_id=someone-id')
  })

  // /unsubscribed tells people it worked, so it has to know when it didn't.
  test.each([{unsubscribed: true}, {unsubscribed_from_genai: true}])(
    'says so when an opt-out was not saved: %j',
    async (body) => {
      mockPut.mockRejectedValue(new Error('timeout'))
      const res = await call('someone-id', body)

      expect(res.statusCode).toBe(502)
      expect(res.body).toBeUndefined()
    },
  )

  // Some mail scanners scramble the name.
  test.each(['a list', 'trazf', 'constructor', 'Genai', ''])(
    'says so when it does not know the list to opt out of: %p',
    async (name) => {
      const res = await call('someone-id', {
        [`unsubscribed_from_${name}`]: true,
      })

      expect(res.statusCode).toBe(502)
      expect(putBody()).toEqual({_update: true})
    },
  )

  test('still answers as before when something else was not saved', async () => {
    mockPut.mockRejectedValue(new Error('timeout'))
    const res = await call('someone-id', {theme_preference: 'dark'})

    expect(res.statusCode).toBe(200)
    expect(res.body).toEqual({id: 'someone-id'})
  })

  test('accepts every attribute shape the repo sends', async () => {
    const attributes = {
      unsubscribed_from_online_presence: true,
      theme_preference: 'dark',
      learner_score: 120,
      interested_in_lifetime_since: 1793059200,
      career_chat: 'yes',
      online_presence: 'yes',
      portfolio_foundations: 'yes',
      project_club: 'yes',
      react_interest: 'some-article-slug',
    }

    await call('someone-id', attributes)

    expect(putBody()).toEqual({...attributes, _update: true})
    expect(loggedEvents('cio_identify_attributes_dropped')).toHaveLength(0)
  })

  test('drops unknown keys and logs their names, not values', async () => {
    await call('someone-id', {
      unsubscribed: true,
      pro: true,
      is_admin: 'yes',
      created_at: 1,
    })

    expect(putBody()).toEqual({unsubscribed: true, _update: true})
    const [[level, , data]] = loggedEvents('cio_identify_attributes_dropped')
    expect(level).toBe('warn')
    expect(data).toEqual({
      cio_id: 'someone-id',
      dropped_keys: ['pro', 'is_admin', 'created_at'],
    })
  })

  test.each([
    ['nested object', {theme_preference: {nested: true}}],
    ['array', {career_chat: ['a', 'b']}],
    ['oversized string', {theme_preference: 'x'.repeat(501)}],
    ['non-boolean unsubscribe', {unsubscribed: 'true'}],
    ['learner_score as string', {learner_score: '100'}],
    ['negative learner_score', {learner_score: -1}],
    ['huge learner_score', {learner_score: 100001}],
    ['NaN timestamp', {interested_in_lifetime_since: Number.NaN}],
    ['malformed email', {email: 'not-an-email'}],
    ['bad list key', {'unsubscribed_from_../x': true}],
  ])('drops a malformed value (%s)', async (_label, body) => {
    await call('someone-id', body)

    expect(putBody()).toEqual({_update: true})
    expect(loggedEvents('cio_identify_attributes_dropped')).toHaveLength(1)
  })

  test('ignores a non-object body', async () => {
    await call('someone-id', 'unsubscribed=true')

    expect(putBody()).toEqual({_update: true})
  })

  test('rejects an email that differs from the existing one', async () => {
    cioHasEmail('owner@example.com')

    await call('someone-id', {
      email: 'attacker@example.com',
      career_chat: 'yes',
    })

    expect(putBody()).toEqual({career_chat: 'yes', _update: true})
    const [[, , data]] = loggedEvents('cio_identify_email_rejected')
    expect(data).toEqual({cio_id: 'someone-id', reason: 'differs'})
    expect(JSON.stringify(mockedLogEvent.mock.calls)).not.toContain(
      'attacker@example.com',
    )
  })

  test('accepts an email equal to the existing one, ignoring case', async () => {
    cioHasEmail('Owner@Example.com')

    await call('someone-id', {email: 'owner@example.com'})

    expect(putBody()).toEqual({email: 'owner@example.com', _update: true})
  })

  test('accepts an email when the contact has none yet', async () => {
    cioHasEmail('')

    await call('someone-id', {email: 'new@example.com'})

    expect(putBody()).toEqual({email: 'new@example.com', _update: true})
  })

  test('accepts an email for a contact Customer.io does not know yet', async () => {
    mockCioGet.mockRejectedValue(
      Object.assign(new Error('not found'), {response: {status: 404}}),
    )

    await call('someone-id', {email: 'new@example.com'})

    expect(putBody()).toEqual({email: 'new@example.com', _update: true})
  })

  test('drops the email when the lookup fails', async () => {
    mockCioGet.mockRejectedValue(
      Object.assign(new Error('boom'), {response: {status: 500}}),
    )

    await call('someone-id', {email: 'new@example.com', unsubscribed: true})

    expect(putBody()).toEqual({unsubscribed: true, _update: true})
    const [[, , data]] = loggedEvents('cio_identify_email_rejected')
    expect(data).toEqual({cio_id: 'someone-id', reason: 'lookup_failed'})
  })

  test('a logged-in owner of the contact may change the email', async () => {
    mockEggGet.mockResolvedValue({data: {contact_id: 'someone-id'}})

    await call(
      'someone-id',
      {email: 'changed@example.com'},
      {cookie: `${ACCESS_TOKEN_KEY}=good-token`},
    )

    expect(mockEggGet).toHaveBeenCalledWith(
      '/api/v1/users/current?minimal=true',
      {headers: {authorization: 'Bearer good-token'}},
    )
    expect(mockCioGet).not.toHaveBeenCalled()
    expect(putBody()).toEqual({email: 'changed@example.com', _update: true})
  })

  describe('leaving a list that stands for our newsletters', () => {
    const TOPICS = 'cio_subscription_preferences.topics.'
    const leave = {unsubscribed_from_genai: true}
    const OFF = {
      ...leave,
      [`${TOPICS}topic_5`]: false,
      [`${TOPICS}topic_6`]: false,
      _update: true,
    }
    const signedIn = {cookie: `${ACCESS_TOKEN_KEY}=good-token`}
    const profile = (customer: Record<string, unknown>) =>
      mockCioGet.mockResolvedValue({data: {customer}})
    const topics = (stored: Record<string, unknown>) =>
      profile({
        attributes: {
          cio_subscription_preferences: JSON.stringify({topics: stored}),
        },
      })
    const asOwner = () =>
      mockEggGet.mockResolvedValue({data: {contact_id: 'someone-id'}})

    test('switches their topics off in the same write', async () => {
      topics({topic_5: false, topic_8: false})
      const res = await call('someone-id', leave)

      expect(res.statusCode).toBe(200)
      expect(putBody()).toEqual(OFF)
      // Whoever has the link mustn't learn what this person got from us.
      expect(res.body).toEqual({id: 'someone-id'})
      expect(loggedEvents('cio_identify_newsletters_switched')).toEqual([
        [
          'info',
          expect.anything(),
          {list: 'genai', on: false, signed_in: false},
        ],
      ])
    })

    test('says so when that was not saved', async () => {
      mockPut.mockRejectedValue(new Error('timeout'))
      const res = await call('someone-id', leave)

      expect(res.statusCode).toBe(502)
      expect(loggedEvents('cio_identify_newsletters_switched')).toEqual([])
    })

    test.each([
      ['nothing stored', {}, ['topic_5', 'topic_6']],
      ['both on', {topic_5: true, topic_6: true}, ['topic_5', 'topic_6']],
      ['one off', {topic_5: false, topic_6: true}, ['topic_6']],
      ['both off', {topic_5: false, topic_6: false}, []],
      ['off, as text', {topic_5: 'false', topic_6: 'true'}, ['topic_6']],
    ])('tells the owner what it switched off: %s', async (_, stored, was) => {
      asOwner()
      topics(stored)
      const res = await call('someone-id', leave, signedIn)

      expect(res.body).toEqual({id: 'someone-id', newsletter_topics: was})
      expect(putBody()).toEqual(OFF)
    })

    test('switches them off when it cannot read what was on', async () => {
      asOwner()
      mockCioGet.mockRejectedValue(new Error('timeout for someone-id'))
      const res = await call('someone-id', leave, signedIn)

      expect(putBody()).toEqual(OFF)
      expect(res.body).toEqual({id: 'someone-id', newsletter_topics: []})
      expect(loggedEvents('cio_identify_topics_unknown')).toEqual([
        ['warn', expect.anything(), {reason: 'status_none'}],
      ])
    })

    test.each(['{"topics":', 'null', {topics: {topic_5: false}}])(
      'offers nothing back when it cannot read what was on: %j',
      async (cio_subscription_preferences) => {
        asOwner()
        profile({attributes: {cio_subscription_preferences}})
        const res = await call('someone-id', leave, signedIn)

        expect(putBody()).toEqual(OFF)
        expect(res.body).toEqual({id: 'someone-id', newsletter_topics: []})
        expect(loggedEvents('cio_identify_topics_unknown')).toHaveLength(1)
      },
    )

    test('switches them off for somebody who gets our mails, also as text', async () => {
      profile({unsubscribed: 'false', attributes: {unsubscribed: 'false'}})
      await call('someone-id', leave)
      expect(putBody()).toEqual(OFF)
      expect(loggedEvents('cio_identify_topics_unknown')).toEqual([])
    })

    test('does not tell somebody else who is signed in', async () => {
      mockEggGet.mockResolvedValue({data: {contact_id: 'my-own-id'}})
      const res = await call('someone-id', leave, signedIn)

      expect(putBody()).toEqual(OFF)
      expect(res.body).toEqual({id: 'someone-id'})
    })

    // Their topics count again if they ever come back.
    test.each([
      {unsubscribed: true, attributes: {}},
      {unsubscribed: 'true', attributes: {}},
      {unsubscribed: 'false', attributes: {unsubscribed: 'true'}},
    ])(
      'leaves the topics of somebody who gets none of our mails: %j',
      async (customer) => {
        profile(customer)
        const res = await call('someone-id', leave)

        expect(res.statusCode).toBe(200)
        expect(putBody()).toEqual({...leave, _update: true})
      },
    )

    test.each(['online_presence', 'onboarding', 'trazf'])(
      'leaves them alone for another list: %s',
      async (name) => {
        const field = `unsubscribed_from_${name}`
        await call('someone-id', {
          [field]: true,
          newsletter_topics: ['topic_5'],
        })

        expect(Object.keys(putBody()).join()).not.toContain('topic')
        expect(mockCioGet).not.toHaveBeenCalled()
      },
    )

    test('the owner gets back what they ask for, and only newsletters', async () => {
      asOwner()
      const res = await call(
        'someone-id',
        {
          unsubscribed_from_genai: false,
          newsletter_topics: ['topic_6', 'topic_8', 5],
        },
        signedIn,
      )

      expect(res).toMatchObject({statusCode: 200, body: {id: 'someone-id'}})
      expect(putBody()).toEqual({
        unsubscribed_from_genai: false,
        [`${TOPICS}topic_6`]: true,
        _update: true,
      })
      expect(loggedEvents('cio_identify_newsletters_switched')).toEqual([
        ['info', expect.anything(), {list: 'genai', on: true, signed_in: true}],
      ])
    })

    test.each([{}, signedIn])(
      'nobody else can switch them on: %j',
      async (visitor) => {
        mockEggGet.mockResolvedValue({data: {contact_id: 'my-own-id'}})
        const res = await call(
          'someone-id',
          {
            unsubscribed_from_genai: false,
            newsletter_topics: ['topic_5'],
            [`${TOPICS}topic_5`]: true,
          },
          visitor,
        )

        expect(res.statusCode).toBe(502)
        expect(putBody()).toEqual({_update: true})
      },
    )

    test('a browser cannot name the topics itself', async () => {
      asOwner()
      await call(
        'someone-id',
        {[`${TOPICS}topic_5`]: true, newsletter_topics: ['topic_5']},
        signedIn,
      )
      expect(putBody()).toEqual({_update: true})
    })
  })

  test('cookie-only callers cannot re-subscribe someone', async () => {
    await call('someone-id', {
      unsubscribed_from_online_presence: false,
      unsubscribed_from_genai: false,
      theme_preference: 'dark',
    })

    expect(putBody()).toEqual({theme_preference: 'dark', _update: true})
    const [[, , fields]] = loggedEvents('cio_identify_resubscribe_rejected')
    expect(fields).toEqual({
      cio_id: 'someone-id',
      keys: ['unsubscribed_from_online_presence', 'unsubscribed_from_genai'],
    })
    // Nor do we look anybody up for them.
    expect(mockCioGet).not.toHaveBeenCalled()
  })

  // Only the button in our own emails does, and Rails tells Customer.io.
  test.each([{}, {cookie: `${ACCESS_TOKEN_KEY}=good-token`}])(
    'nobody takes back a no to everything here: %j',
    async (visitor) => {
      mockEggGet.mockResolvedValue({data: {contact_id: 'someone-id'}})
      for (const value of [false, 'false', 0, null]) {
        mockPut.mockClear()
        const res = await call('someone-id', {unsubscribed: value}, visitor)
        expect(putBody()).toEqual({_update: true})
        if (value === false) expect(res.statusCode).toBe(502)
      }
    },
  )

  test.each([
    {unsubscribed: true, attributes: {}},
    {unsubscribed: 'false', attributes: {unsubscribed: 'true'}},
  ])(
    'the owner hears that one list brings no mail after a no to everything: %j',
    async (customer) => {
      mockEggGet.mockResolvedValue({data: {contact_id: 'someone-id'}})
      mockCioGet.mockResolvedValue({data: {customer}})
      const res = await call(
        'someone-id',
        {unsubscribed_from_online_presence: false},
        {cookie: `${ACCESS_TOKEN_KEY}=good-token`},
      )
      expect(res.statusCode).toBe(502)
      expect(putBody()).toEqual({_update: true})
    },
  )

  test('the logged-in owner may re-subscribe', async () => {
    mockEggGet.mockResolvedValue({data: {contact_id: 'someone-id'}})

    await call(
      'someone-id',
      {unsubscribed_from_online_presence: false},
      {cookie: `${ACCESS_TOKEN_KEY}=good-token`},
    )

    expect(putBody()).toEqual({
      unsubscribed_from_online_presence: false,
      _update: true,
    })
  })

  // The unsubscribe button of Gmail and other mail apps switches off only this.
  describe('somebody who switched our emails off in their mail app', () => {
    const cookie = `${ACCESS_TOKEN_KEY}=good-token`
    const preferences = (stored: unknown) =>
      mockCioGet.mockResolvedValue({
        data: {
          customer: {
            attributes: {cio_subscription_preferences: JSON.stringify(stored)},
          },
        },
      })
    beforeEach(() =>
      mockEggGet.mockResolvedValue({data: {contact_id: 'someone-id'}}),
    )

    test.each([
      [{unsubscribed_from_online_presence: false}, false],
      [{unsubscribed_from_online_presence: false}, 'false'],
      [{unsubscribed_from_genai: false, newsletter_topics: ['topic_5']}, false],
    ])('hears that %j did not work', async (body, email) => {
      preferences({channels: {email}})
      const res = await call('someone-id', body, {cookie})

      expect(res.statusCode).toBe(502)
      expect(putBody()).toEqual({_update: true})
      // Nothing broke, so it's no error.
      expect(loggedEvents('cio_identify_opt_in_not_saved')).toEqual([
        ['warn', expect.anything(), {reason: 'email_off'}],
      ])
    })

    test('is an error when the write failed as well', async () => {
      preferences({channels: {email: false}})
      mockPut.mockRejectedValue(new Error('timeout'))
      await call(
        'someone-id',
        {unsubscribed_from_online_presence: false},
        {cookie},
      )
      expect(loggedEvents('cio_identify_opt_in_not_saved')).toEqual([
        ['error', expect.anything(), {reason: 'write_failed'}],
      ])
    })

    test('is not offered newsletters back that would not come', async () => {
      preferences({topics: {topic_5: true}, channels: {email: false}})
      const res = await call(
        'someone-id',
        {unsubscribed_from_genai: true},
        {cookie},
      )

      expect(res.body).toEqual({id: 'someone-id', newsletter_topics: []})
      expect(putBody()).toMatchObject({
        'cio_subscription_preferences.topics.topic_5': false,
        'cio_subscription_preferences.topics.topic_6': false,
      })
      expect(loggedEvents('cio_identify_topics_unknown')).toEqual([])
    })

    test('can still opt out', async () => {
      preferences({channels: {email: false}})
      const res = await call('someone-id', {unsubscribed: true})
      expect(res.statusCode).toBe(200)
      expect(putBody()).toEqual({unsubscribed: true, _update: true})
    })

    test.each([
      {channels: {email: true}},
      {channels: {push: false}},
      {topics: {topic_5: false}},
    ])('does not stop somebody with %j', async (stored) => {
      preferences(stored)
      const res = await call(
        'someone-id',
        {unsubscribed_from_online_presence: false},
        {cookie},
      )
      expect(res.statusCode).toBe(200)
      expect(putBody()).toEqual({
        unsubscribed_from_online_presence: false,
        _update: true,
      })
    })

    test('does not stop anybody when we cannot tell', async () => {
      mockCioGet.mockRejectedValue(new Error('timeout for someone-id'))
      const res = await call(
        'someone-id',
        {unsubscribed_from_online_presence: false},
        {cookie},
      )
      expect(res.statusCode).toBe(200)
      expect(putBody()).toEqual({
        unsubscribed_from_online_presence: false,
        _update: true,
      })
    })
  })

  test("a logged-in user can't re-subscribe someone else", async () => {
    mockEggGet.mockResolvedValue({data: {contact_id: 'my-own-id'}})

    await call(
      'someone-id',
      {unsubscribed_from_online_presence: false},
      {cookie: `${ACCESS_TOKEN_KEY}=good-token`},
    )

    expect(putBody()).toEqual({_update: true})
  })

  test('checks token ownership once for re-subscribe and email', async () => {
    mockEggGet.mockResolvedValue({data: {contact_id: 'someone-id'}})

    await call(
      'someone-id',
      {unsubscribed_from_genai: false, email: 'changed@example.com'},
      {cookie: `${ACCESS_TOKEN_KEY}=good-token`},
    )

    expect(mockEggGet).toHaveBeenCalledTimes(1)
    expect(putBody()).toEqual({
      unsubscribed_from_genai: false,
      email: 'changed@example.com',
      _update: true,
    })
  })

  test("a logged-in user can't change someone else's email", async () => {
    mockEggGet.mockResolvedValue({data: {contact_id: 'my-own-id'}})

    await call(
      'someone-id',
      {email: 'attacker@example.com'},
      {cookie: `${ACCESS_TOKEN_KEY}=good-token`},
    )

    expect(putBody()).toEqual({_update: true})
  })

  test('encodes allowed characters in the path segment', async () => {
    await call('person@example.com')

    expect(mockPut.mock.calls[0][0]).toBe(
      'https://track.customer.io/api/v1/customers/person%40example.com',
    )
  })

  test.each([
    ['path traversal', '../../customers/other'],
    ['dots only', '..'],
    ['query injection', 'abc?x=1'],
    ['too long', 'a'.repeat(101)],
    ['array', ['a', 'b']],
    ['empty', ''],
  ])(
    'rejects an invalid id (%s) without calling Customer.io',
    async (_l, id) => {
      const res = await call(id, {unsubscribed: true})

      expect(res.statusCode).toBe(200)
      expect(res.json).not.toHaveBeenCalled()
      expect(res.setHeader).not.toHaveBeenCalled()
      expect(mockPut).not.toHaveBeenCalled()
      expect(mockCioGet).not.toHaveBeenCalled()
    },
  )

  test('non-POST requests 404', async () => {
    const res = await call('someone-id', {}, {method: 'GET'})

    expect(res.statusCode).toBe(404)
    expect(mockPut).not.toHaveBeenCalled()
  })
})
