/**
 * @jest-environment node
 *
 * Someone's last payment is only ever shown to them. These run the page's real
 * getServerSideProps, with Rails, the database and Stripe faked.
 */
import {pgQuery} from '@/db'
import {stripeAdapter} from '@/adapters/stripe-adapter'
import {getServerSideProps as forever} from '@/pages/forever'
import * as claudeCode from '@/pages/workshop/claude-code'
import * as cursor from '@/pages/workshop/cursor'

jest.mock('@/db', () => ({pgQuery: jest.fn()}))
jest.mock('@/adapters/stripe-adapter', () => ({
  stripeAdapter: {getSubscription: jest.fn()},
}))
// Only the pages' server code runs here, so their components can be empty.
jest.mock('@/components/app/layout', () => () => null)
jest.mock('@/context/viewer-context', () => ({useViewer: jest.fn()}))
jest.mock('@/app/_trpc/client', () => ({trpc: {}}))
jest.mock('@/components/markdown', () => () => null)
jest.mock('@/components/workshop/shared/styles.css', () => ({}))

const ME = {id: 42, email: 'me@example.com', subscription: 'sub_mine'}
const VICTIM = {
  id: 7,
  email: 'victim@example.com',
  subscription: 'sub_victim',
}
const people = [ME, VICTIM]
const amounts: Record<string, number> = {sub_mine: 25000, sub_victim: 9900}

const realFetch = global.fetch
const fetchMock = jest.fn()
const logged = jest.fn()
const setHeader = jest.fn()

const load = async (page: any, token?: string, userCookie?: unknown) => {
  const cookies: Record<string, string> = {}
  if (token) cookies.eh_token_2020_11_22 = token
  if (userCookie) cookies.eh_user = JSON.stringify(userCookie)
  const {props} = await page({
    req: {cookies, headers: {}, method: 'GET', url: '/'},
    res: {
      getHeader: () => undefined,
      setHeader,
      statusCode: 200,
    },
    query: {},
    resolvedUrl: '/',
  })
  return props
}

beforeEach(() => {
  jest.clearAllMocks()
  process.env.NEXT_PUBLIC_AUTH_DOMAIN = 'https://rails.example'
  for (const level of ['log', 'info', 'warn', 'error', 'debug'] as const) {
    jest.spyOn(console, level).mockImplementation(logged)
  }
  global.fetch = fetchMock as any
  // Like Rails: a good token gets its owner, anything else an empty 403.
  fetchMock.mockImplementation(async (_url: string, {headers}: any) =>
    headers.Authorization === 'Bearer my-token'
      ? new Response(JSON.stringify(ME), {status: 200})
      : new Response('', {status: 403}),
  )
  // Like the database: finds whoever the query asks for, by id or by email.
  jest.mocked(pgQuery).mockImplementation((async (
    _sql: string,
    params: unknown[],
  ) => ({
    rows: people
      .filter(({id, email}) => params.includes(id) || params.includes(email))
      .map(({id, email, subscription}) => ({
        stripe_subscription_id: subscription,
        stripe_customer_id: `cus_${id}`,
        account_id: String(id),
        user_id: id,
        email,
      }))
      .slice(-1),
  })) as any)
  jest.mocked(stripeAdapter.getSubscription).mockImplementation((async (
    id: string,
  ) => ({
    id,
    latest_invoice: {charge: {amount: amounts[id]}},
  })) as any)
})

afterEach(() => jest.restoreAllMocks())
afterAll(() => {
  global.fetch = realFetch
})

test('the workshop pages load nothing on the server', () => {
  expect(claudeCode).not.toHaveProperty('getServerSideProps')
  expect(cursor).not.toHaveProperty('getServerSideProps')
})

describe('/forever', () => {
  test("a made-up token and someone else's email gets nothing", async () => {
    const props = await load(forever, 'made-up', {email: VICTIM.email})

    expect(props.lastCharge ?? null).toBeNull()
    expect(pgQuery).not.toHaveBeenCalled()
    expect(stripeAdapter.getSubscription).not.toHaveBeenCalled()
  })

  test("my token and someone else's details never reaches theirs", async () => {
    await load(forever, 'my-token', VICTIM)

    expect(stripeAdapter.getSubscription).not.toHaveBeenCalledWith('sub_victim')
  })

  test('nobody signed in gets nothing', async () => {
    expect(await load(forever, undefined, VICTIM)).toEqual({})
    expect(pgQuery).not.toHaveBeenCalled()
  })

  test('no emails or Stripe ids go into the logs', async () => {
    await load(forever, 'my-token', ME)

    expect(JSON.stringify(logged.mock.calls)).not.toMatch(
      /example\.com|sub_|cus_/,
    )
  })
})

test('a member sees their own amount, and the page carries nothing else', async () => {
  const mine = {hasSubscription: true, amountPaid: 250}

  expect(await load(forever, 'my-token')).toEqual({lastCharge: mine})
  expect(await load(forever, 'my-token', VICTIM)).toEqual({lastCharge: mine})
  expect(pgQuery).toHaveBeenLastCalledWith(
    expect.stringMatching(/order by .*created_at desc.*\s+limit 1/),
    [ME.id],
  )
  expect(fetchMock).toHaveBeenCalled()
  for (const [url] of fetchMock.mock.calls) {
    expect(url).toBe('https://rails.example/api/v1/users/current?minimal=true')
  }
})

test.each([
  ['signed in', 'my-token'],
  ['refused', 'made-up'],
  ['signed out', undefined],
])('nothing may cache the page: %s', async (_name, token) => {
  await load(forever, token)

  expect(setHeader).toHaveBeenCalledWith('Cache-Control', 'private, no-store')
})

test.each([
  [
    'the database',
    () => jest.mocked(pgQuery),
    {code: '42703'},
    {stage: 'db', error_type: 'Error', error_code: '42703'},
  ],
  [
    'Stripe',
    () => jest.mocked(stripeAdapter.getSubscription),
    {type: 'StripeInvalidRequestError', code: 'resource_missing'},
    {
      stage: 'stripe',
      error_type: 'StripeInvalidRequestError',
      error_code: 'resource_missing',
    },
  ],
  [
    'Stripe, with odd error fields,',
    () => jest.mocked(stripeAdapter.getSubscription),
    {type: 'me@example.com', code: {id: 'sub_mine'}},
    {stage: 'stripe', error_type: 'Error'},
  ],
])(
  'when %s fails, the page still loads and the log says where, not who',
  async (_name, dependency, fields, expected) => {
    dependency().mockRejectedValueOnce(
      Object.assign(new Error('No such subscription: sub_mine'), fields),
    )

    expect(await load(forever, 'my-token')).toEqual({lastCharge: null})
    const lines = logged.mock.calls
      .map(([line]) => String(line))
      .filter((line) => line.includes('subscription.last_charge_failed'))
      .map((line) => JSON.parse(line))
    expect(lines).toEqual([
      {event: 'subscription.last_charge_failed', ...expected},
    ])
  },
)

test.each<[string, () => Promise<Response>]>([
  ['Rails is down', async () => new Response('<h1>Sorry</h1>', {status: 502})],
  [
    'Rails breaks with JSON that has an id',
    async () => new Response('{"id":7}', {status: 500}),
  ],
  ['Rails answers with nobody', async () => new Response('{}', {status: 200})],
  ...[
    '0',
    '-7',
    '7.5',
    '9007199254740993',
    '1e300',
    '"7"',
    'true',
    '[7]',
    'null',
  ].map((id): [string, () => Promise<Response>] => [
    `Rails answers with the id ${id}`,
    async () => new Response(`{"id":${id}}`, {status: 200}),
  ]),
  [
    'the network fails',
    async () => {
      throw new Error('ECONNRESET')
    },
  ],
])('when %s, nobody is looked up', async (_name, rails) => {
  fetchMock.mockImplementation(rails)

  expect(await load(forever, 'my-token', VICTIM)).toEqual({lastCharge: null})
  expect(pgQuery).not.toHaveBeenCalled()
})
