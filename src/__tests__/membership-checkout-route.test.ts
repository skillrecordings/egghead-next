import axios from 'axios'
import type {NextApiRequest, NextApiResponse} from 'next'
import membershipCheckout from '@/pages/api/users/membership-checkout'
import {getTokenFromCookieHeaders} from '@/utils/auth'
import {logEvent} from '@/utils/structured-log'
import {getPool} from '@/lib/db'

jest.mock('axios', () => ({__esModule: true, default: {get: jest.fn()}}))
jest.mock('@/utils/auth', () => ({getTokenFromCookieHeaders: jest.fn()}))
jest.mock('@/lib/db', () => ({getPool: jest.fn()}))
jest.mock('@/utils/structured-log', () => ({logEvent: jest.fn()}))

const viewer = {
  id: 3,
  email: 'free@example.invalid',
  is_pro: false,
  is_instructor: false,
  is_verified: true,
  accounts: [],
}
const eligible = {eligible: 1, ownsPlan: 0, hasSeat: 0, pending: 0}
const execute = jest.fn()
const get = jest.mocked(axios.get)
const env = process.env
const selected = {viewerId: viewer.id, plan: 'monthly'}
const bearer = {authorization: 'Bearer fixture'}

async function route(
  body: unknown = selected,
  headers: NextApiRequest['headers'] = bearer,
  method = 'POST',
) {
  // SAFETY: this fixture implements all fields the handler reads or writes.
  const req = {
    body,
    headers: {host: 'egghead.io', ...headers},
    method,
  } as NextApiRequest
  const res = {
    setHeader: jest.fn(),
    status: jest.fn().mockReturnThis(),
    end: jest.fn(),
    json: jest.fn(),
  }
  // SAFETY: the handler never uses native socket methods.
  await membershipCheckout(req, res as unknown as NextApiResponse)
  expect(res.setHeader).toHaveBeenCalledWith(
    'Cache-Control',
    'private, no-store',
  )
  expect(
    JSON.stringify([res.json.mock.calls, jest.mocked(logEvent).mock.calls]),
  ).not.toMatch(/fixture|@|private-error/)
  return {
    status: res.status.mock.calls[0][0],
    body: res.json.mock.calls[0]?.[0],
  }
}

beforeEach(() => {
  jest.resetAllMocks()
  process.env = {
    ...env,
    NEXT_PUBLIC_EGGHEAD_INDIVIDUAL_CHECKOUT: '1',
    VERCEL_ENV: 'production',
    NEXT_PUBLIC_AUTH_DOMAIN: 'https://app.example.invalid',
  }
  jest
    .mocked(getTokenFromCookieHeaders)
    .mockReturnValue({eggheadToken: '', loginRequired: true})
  get.mockResolvedValue({data: viewer})
  // SAFETY: the reader uses only the pool's execute method.
  jest
    .mocked(getPool)
    .mockReturnValue({execute} as unknown as ReturnType<typeof getPool>)
  execute.mockResolvedValue([[eligible]])
})
afterEach(() => {
  process.env = env
})

it('uses only the authenticated Rails user and asks for their own membership', async () => {
  expect(await route()).toEqual({status: 200, body: {route: 'individual'}})
  expect(get).toHaveBeenCalledWith(
    'https://app.example.invalid/api/v1/users/current?minimal=true',
    {
      headers: {Authorization: 'Bearer fixture'},
      timeout: 4500,
      maxRedirects: 0,
    },
  )
  expect(execute).toHaveBeenCalledWith(
    {sql: expect.stringMatching(/^\s*SELECT/), timeout: 3500},
    [viewer.email, '3'],
  )
})
it('accepts a cookie-only session', async () => {
  jest
    .mocked(getTokenFromCookieHeaders)
    .mockReturnValue({eggheadToken: 'fixture', loginRequired: false})
  expect(await route(selected, {})).toEqual({
    status: 200,
    body: {route: 'individual'},
  })
})
it.each(['monthly', 'quarterly', 'annual', null])(
  'requires no identity lookup to choose the signed-out path for %s',
  async (plan) => {
    expect(await route({viewerId: null, plan}, {})).toEqual({
      status: 200,
      body: {route: plan ? 'individual' : 'classic'},
    })
    expect(get).not.toHaveBeenCalled()
    expect(execute).not.toHaveBeenCalled()
  },
)
it.each(['', 'true', '0'])(
  'does nothing with a disabled switch (%s)',
  async (setting) => {
    process.env.NEXT_PUBLIC_EGGHEAD_INDIVIDUAL_CHECKOUT = setting
    expect((await route()).status).toBe(404)
    expect(get).not.toHaveBeenCalled()
  },
)
it('excludes previews, other hosts and GET', async () => {
  expect(
    (await route(selected, {...bearer, host: 'preview.vercel.app'})).status,
  ).toBe(404)
  expect((await route(selected, bearer, 'GET')).status).toBe(404)
  process.env.VERCEL_ENV = 'preview'
  expect((await route()).status).toBe(404)
  expect(get).not.toHaveBeenCalled()
})
it('refuses email, malformed requests and stale browser credentials before any read', async () => {
  expect(
    (await route({...selected, email: 'arbitrary@example.invalid'})).status,
  ).toBe(400)
  expect((await route({...selected, plan: 'yearly'})).status).toBe(400)
  expect((await route(selected, {})).status).toBe(409)
  expect((await route({viewerId: null, plan: 'annual'})).status).toBe(409)
  jest
    .mocked(getTokenFromCookieHeaders)
    .mockReturnValue({eggheadToken: 'other', loginRequired: false})
  expect((await route()).status).toBe(409)
  expect(get).not.toHaveBeenCalled()
  expect(execute).not.toHaveBeenCalled()
})
it.each([{is_pro: true}, {is_instructor: true}])(
  'never offers another plan to %j',
  async (flags) => {
    get.mockResolvedValue({data: {...viewer, ...flags}})
    expect((await route()).body).toEqual({route: 'covered'})
    expect(execute).not.toHaveBeenCalled()
  },
)
it.each([
  {is_verified: false},
  {subscription: {active: false}},
  {accounts: [{stripe_customer_id: 'existing', subscriptions: []}]},
  {accounts: [{stripe_customer_id: null, subscriptions: [{}]}]},
  {memberships: [{status: 'canceled'}]},
])(
  'keeps previous billing and unverified accounts on the original path %j',
  async (fields) => {
    get.mockResolvedValue({data: {...viewer, ...fields}})
    expect((await route()).body).toEqual({route: 'classic'})
  },
)
it('keeps accounts without a matching import and explicitly selected classic quotes on the old site', async () => {
  execute
    .mockResolvedValueOnce([[]])
    .mockResolvedValueOnce([[{...eligible, eligible: 0}]])
  expect((await route()).body).toEqual({route: 'classic'})
  expect((await route()).body).toEqual({route: 'classic'})
  expect((await route({...selected, plan: null})).body).toEqual({
    route: 'classic',
  })
})
it.each(['josé@example.invalid', 'member@école.invalid'])(
  'preserves classic checkout for a Rails address unsupported by the new site, after checking for existing payments (%s)',
  async (email) => {
    get.mockResolvedValue({data: {...viewer, email}})
    expect(await route()).toEqual({status: 200, body: {route: 'classic'}})
    expect(execute).toHaveBeenCalledWith(expect.anything(), [email, '3'])
    execute.mockResolvedValueOnce([[{...eligible, pending: 1}]])
    expect((await route()).body).toEqual({route: 'pending'})
    process.env.NEXT_PUBLIC_EGGHEAD_INDIVIDUAL_CHECKOUT = 'paused'
    execute.mockResolvedValueOnce([[{...eligible, hasSeat: 1}]])
    expect((await route()).body).toEqual({route: 'profile'})
    expect((await route()).body).toEqual({route: 'classic'})
  },
)
it.each(['', 'broken', 'a@@example.invalid', 'two words@example.invalid'])(
  'does not start a payment with a malformed Rails address (%s)',
  async (email) => {
    get.mockResolvedValue({data: {...viewer, email}})
    expect(await route()).toEqual({status: 503, body: undefined})
    expect(execute).not.toHaveBeenCalled()
  },
)
it.each([
  {change: {ownsPlan: 1, pending: 1}, result: 'profile'},
  {change: {hasSeat: 1}, result: 'profile'},
  {change: {pending: 1}, result: 'pending'},
])(
  'protects a current or pending purchase even through the old form or during a pause %j',
  async ({change, result}) => {
    execute.mockResolvedValue([[{...eligible, ...change}]])
    expect((await route()).body).toEqual({route: result})
    expect((await route({...selected, plan: null})).body).toEqual({
      route: result,
    })
    process.env.NEXT_PUBLIC_EGGHEAD_INDIVIDUAL_CHECKOUT = 'paused'
    expect((await route()).body).toEqual({route: result})
    expect((await route({viewerId: null, plan: 'annual'}, {})).body).toEqual({
      route: 'classic',
    })
  },
)
it('does not start either checkout on missing identity, failed or malformed reads', async () => {
  get
    .mockResolvedValueOnce({data: null})
    .mockResolvedValueOnce({data: {...viewer, id: 4}})
    .mockRejectedValueOnce(new Error('private-error'))
  execute
    .mockRejectedValueOnce(new Error('private-error'))
    .mockResolvedValueOnce([[{hasSeat: 0}]])
  for (let i = 0; i < 5; i++) {
    expect(await route()).toEqual({status: 503, body: undefined})
  }
  expect(execute).toHaveBeenCalledTimes(2)
})

function withoutPlatformEnv() {
  process.env = {
    ...process.env,
    NODE_ENV: 'production',
    NEXT_PUBLIC_DEPLOYMENT_URL: 'https://egghead.io',
  }
  delete process.env.VERCEL_ENV
}

it.each(['1', 'paused'])(
  'uses the main production URL when Vercel omits system variables in mode %s',
  async (mode) => {
    withoutPlatformEnv()
    process.env.NEXT_PUBLIC_EGGHEAD_INDIVIDUAL_CHECKOUT = mode
    for (const plan of ['monthly', 'quarterly', 'annual', null]) {
      expect(await route({viewerId: null, plan}, {})).toEqual({
        status: 200,
        body: {route: mode === '1' && plan ? 'individual' : 'classic'},
      })
    }
    expect(get).not.toHaveBeenCalled()
    expect(execute).not.toHaveBeenCalled()
    expect((await route()).body).toEqual({
      route: mode === '1' ? 'individual' : 'classic',
    })
    execute.mockResolvedValueOnce([[{...eligible, hasSeat: 1}]])
    expect((await route()).body).toEqual({route: 'profile'})
    execute.mockResolvedValueOnce([[{...eligible, pending: 1}]])
    expect((await route({...selected, plan: null})).body).toEqual({
      route: 'pending',
    })
    expect(execute).toHaveBeenCalledTimes(3)
  },
)

it.each([
  {VERCEL_ENV: 'preview'},
  {VERCEL_ENV: 'development'},
  {VERCEL_ENV: ''},
  {NODE_ENV: 'development'},
  {NEXT_PUBLIC_DEPLOYMENT_URL: 'https://preview.example.invalid'},
  {NEXT_PUBLIC_DEPLOYMENT_URL: 'https://egghead.io.example.invalid'},
  {NEXT_PUBLIC_DEPLOYMENT_URL: 'http://egghead.io'},
  {NEXT_PUBLIC_DEPLOYMENT_URL: undefined},
] as const)(
  'rejects a non-production target before any account read %j',
  async (change) => {
    withoutPlatformEnv()
    process.env = {...process.env, ...change}
    expect((await route()).status).toBe(404)
    expect(logEvent).toHaveBeenCalledWith('debug', 'checkout.route.skipped', {
      reason: 'environment',
    })
    expect(get).not.toHaveBeenCalled()
    expect(execute).not.toHaveBeenCalled()
  },
)

it('diagnoses disabled, wrong host and wrong method separately without sending request data', async () => {
  withoutPlatformEnv()
  const skipped = (reason: string) => {
    expect(logEvent).toHaveBeenLastCalledWith(
      'debug',
      'checkout.route.skipped',
      {
        reason,
      },
    )
  }
  expect(
    (await route(selected, {...bearer, host: 'preview.example.invalid'}))
      .status,
  ).toBe(404)
  skipped('host')
  expect((await route(selected, bearer, 'GET')).status).toBe(404)
  skipped('method')
  delete process.env.NEXT_PUBLIC_EGGHEAD_INDIVIDUAL_CHECKOUT
  expect((await route()).status).toBe(404)
  skipped('disabled')
  const staged = {...bearer, host: 'preview.example.invalid'}
  expect((await route(selected, staged)).status).toBe(404)
  skipped('disabled')
  process.env.VERCEL_ENV = 'preview'
  expect((await route(selected, staged)).status).toBe(404)
  skipped('environment')
  expect(getTokenFromCookieHeaders).not.toHaveBeenCalled()
  expect(get).not.toHaveBeenCalled()
  expect(execute).not.toHaveBeenCalled()
})
