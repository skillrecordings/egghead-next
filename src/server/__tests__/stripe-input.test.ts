import {stripeRouter} from '../routers/stripe'
import {subscriptionDetailsRouter} from '../routers/subscription-detail'
import {stripe} from '@/utils/stripe'
import {loadCurrentUser, loadUserAccounts} from '@/lib/users'
import {fetchRequestHandler} from '@trpc/server/adapters/fetch'
import {
  checkoutSessionIdSchema,
  recentCheckout,
  stripeCustomerIdSchema,
} from '../stripe-input'
import handler from '@/pages/api/stripe/checkout/session'
import type {NextApiRequest, NextApiResponse} from 'next'

jest.mock('@/utils/stripe', () => ({
  stripe: {
    checkout: {sessions: {retrieve: jest.fn()}},
    customers: {retrieve: jest.fn()},
    charges: {retrieve: jest.fn()},
    billingPortal: {sessions: {create: jest.fn()}},
    subscriptions: {list: jest.fn()},
    invoices: {retrieveUpcoming: jest.fn()},
  },
}))
jest.mock('@/lib/feature-flags', () => ({getFeatureFlag: jest.fn()}))
jest.mock('@/utils/stripe-customer', () => ({
  findStripeCustomerIdByEmail: jest.fn(),
}))
jest.mock('@/lib/users', () => ({
  loadCurrentUser: jest.fn(),
  loadUserAccounts: jest.fn(),
}))
jest.mock('@/lib/logging', () => ({withPagesApiLogging: (fn: unknown) => fn}))

const sessionId = 'cs_test_example123'
const customerId = 'cus_example123'
const HOUR = 60 * 60
const hoursAgo = (hours: number) => Math.floor(Date.now() / 1000) - hours * HOUR
const context = {userToken: 'test-token'} as any
const caller = stripeRouter.createCaller(context)
const subscriptions = subscriptionDetailsRouter.createCaller(context)
const retrieve = stripe.checkout.sessions.retrieve as jest.Mock
const customers = stripe.customers.retrieve as jest.Mock
const charges = stripe.charges.retrieve as jest.Mock
const portal = stripe.billingPortal.sessions.create as jest.Mock

async function api(session_id: unknown) {
  const res = {
    status: jest.fn().mockReturnThis(),
    end: jest.fn(),
    json: jest.fn(),
  }
  await handler(
    {method: 'GET', query: {session_id}} as unknown as NextApiRequest,
    res as unknown as NextApiResponse,
  )
  return res
}

beforeEach(() => {
  jest.clearAllMocks()
  jest.spyOn(console, 'error').mockImplementation(() => {})
  jest.spyOn(console, 'log').mockImplementation(() => {})
  ;(stripe.subscriptions.list as jest.Mock).mockResolvedValue({data: []})
  ;(loadCurrentUser as jest.Mock).mockResolvedValue({id: 1})
  ;(loadUserAccounts as jest.Mock).mockResolvedValue([
    {stripe_customer_id: customerId},
  ])
})
afterEach(() => jest.restoreAllMocks())

test.each([
  '',
  'bogus',
  'cs_',
  'cus_wrong',
  'cs_has spaces',
  'cs_' + 'x'.repeat(253),
])('checkout input rejects %s before Stripe', async (checkoutSessionId) => {
  expect(checkoutSessionIdSchema.safeParse(checkoutSessionId).success).toBe(
    false,
  )
  await expect(
    caller.checkoutSessionById({checkoutSessionId}),
  ).rejects.toMatchObject({code: 'BAD_REQUEST'})
  expect(retrieve).not.toHaveBeenCalled()
  expect((await api(checkoutSessionId)).status).toHaveBeenCalledWith(400)
})

test.each([
  undefined,
  '',
  'bogus',
  'cus_',
  'cs_test_wrong',
  'cus_' + 'x'.repeat(252),
])(
  'customer input rejects %s before ownership or Stripe',
  async (stripeCustomerId) => {
    expect(stripeCustomerIdSchema.safeParse(stripeCustomerId).success).toBe(
      false,
    )
    await expect(
      subscriptions.forStripeCustomerId({stripeCustomerId} as any),
    ).rejects.toMatchObject({code: 'BAD_REQUEST'})
    expect(loadCurrentUser).not.toHaveBeenCalled()
    expect(loadUserAccounts).not.toHaveBeenCalled()
    expect(portal).not.toHaveBeenCalled()
  },
)

test('Stripe resource_missing becomes NOT_FOUND / HTTP 404', async () => {
  retrieve.mockRejectedValue({code: 'resource_missing'})
  await expect(
    caller.checkoutSessionById({checkoutSessionId: sessionId}),
  ).rejects.toMatchObject({code: 'NOT_FOUND'})
  expect((await api(sessionId)).status).toHaveBeenCalledWith(404)
})

test('customerless checkout becomes BAD_REQUEST / HTTP 400 without a customer lookup', async () => {
  retrieve.mockResolvedValue({
    id: sessionId,
    customer: null,
    created: hoursAgo(0),
  })
  await expect(
    caller.checkoutSessionById({checkoutSessionId: sessionId}),
  ).rejects.toMatchObject({code: 'BAD_REQUEST'})
  expect(customers).not.toHaveBeenCalled()
  expect((await api(sessionId)).status).toHaveBeenCalledWith(400)
})

test('missing checkout customer becomes NOT_FOUND', async () => {
  retrieve.mockResolvedValue({
    id: sessionId,
    customer: customerId,
    created: hoursAgo(0),
  })
  customers.mockRejectedValue({code: 'resource_missing'})
  await expect(
    caller.checkoutSessionById({checkoutSessionId: sessionId}),
  ).rejects.toMatchObject({code: 'NOT_FOUND'})
})

test('owned missing customer becomes NOT_FOUND after ownership check', async () => {
  portal.mockRejectedValue({code: 'resource_missing'})
  await expect(
    subscriptions.forStripeCustomerId({stripeCustomerId: customerId}),
  ).rejects.toMatchObject({code: 'NOT_FOUND'})
  expect(loadCurrentUser).toHaveBeenCalledWith('test-token')
  expect(loadUserAccounts).toHaveBeenCalledWith({
    token: 'test-token',
    user_id: 1,
  })
})

test.each([
  ['an unfinished checkout never hides the plan', 'past_due'],
  ['nor for a paid plan', 'active'],
])('%s', async (_name, status) => {
  const plan = (id: string, planStatus: string) => ({
    id,
    status: planStatus,
    latest_invoice: {id: 'in_example'},
    items: {data: [{price: {product: {name: 'Pro'}}}]},
  })
  portal.mockResolvedValue({url: 'https://example.invalid/portal'})
  customers.mockResolvedValue({id: customerId, balance: 0})
  ;(stripe.subscriptions.list as jest.Mock).mockResolvedValue({
    data: [plan('sub_unfinished', 'incomplete'), plan('sub_theirs', status)],
  })
  ;(stripe.invoices.retrieveUpcoming as jest.Mock).mockResolvedValue(null)
  const result = await subscriptions.forStripeCustomerId({
    stripeCustomerId: customerId,
  })
  expect(result.subscription?.id).toBe('sub_theirs')
  expect(portal).toHaveBeenCalledWith(
    expect.objectContaining({customer: customerId}),
  )
})

test('unowned customer never reaches Stripe', async () => {
  await expect(
    subscriptions.forStripeCustomerId({stripeCustomerId: 'cus_other123'}),
  ).rejects.toMatchObject({code: 'NOT_FOUND'})
  expect(portal).not.toHaveBeenCalled()
})

test('unexpected Stripe failures remain internal errors', async () => {
  retrieve.mockRejectedValue(new Error('provider unavailable'))
  await expect(
    caller.checkoutSessionById({checkoutSessionId: sessionId}),
  ).rejects.toMatchObject({code: 'INTERNAL_SERVER_ERROR'})
  expect((await api(sessionId)).status).toHaveBeenCalledWith(500)
})

const paidCheckout = (created?: number) => {
  const customer = {id: customerId, email: 'buyer@example.invalid'}
  retrieve.mockResolvedValue({
    id: sessionId,
    created,
    customer,
    amount_total: 2500,
    payment_status: 'paid',
    mode: 'setup',
  })
  customers.mockResolvedValue(customer)
}
const lookups: [string, () => Promise<unknown>][] = [
  [
    'checkoutSessionById',
    () => caller.checkoutSessionById({checkoutSessionId: sessionId}),
  ],
  [
    'postCheckoutDetails',
    () => caller.postCheckoutDetails({checkoutSessionId: sessionId}),
  ],
]

test.each(lookups)(
  '%s answers a buyer who paid just before the checkout closed',
  async (_name, lookup) => {
    paidCheckout(hoursAgo(24))
    await expect(lookup()).resolves.toMatchObject({
      customer: {email: 'buyer@example.invalid'},
    })
  },
)

test.each(lookups)(
  '%s says nothing about an older checkout',
  async (_name, lookup) => {
    for (const created of [hoursAgo(26), undefined]) {
      paidCheckout(created)
      await expect(lookup()).rejects.toMatchObject({code: 'NOT_FOUND'})
    }
    expect(customers).not.toHaveBeenCalled()
  },
)

test('the checkout API has the same limit', async () => {
  paidCheckout(hoursAgo(24))
  expect((await api(sessionId)).status).toHaveBeenCalledWith(200)
  for (const created of [hoursAgo(26), undefined]) {
    paidCheckout(created)
    const response = await api(sessionId)
    expect(response.status).toHaveBeenCalledWith(404)
    expect(response.json).not.toHaveBeenCalled()
  }
})

const kinds: [string, object][] = [
  ['payment', {payment_intent: {charges: {data: [{id: 'ch_example123'}]}}}],
  ['subscription', {invoice: {charge: 'ch_example123'}}],
]

test.each(kinds)(
  'postCheckoutDetails has the limit for a %s checkout too',
  async (mode, details) => {
    const customer = {id: customerId, email: 'buyer@example.invalid'}
    const checkout = {id: sessionId, customer: customerId, mode, ...details}
    customers.mockResolvedValue(customer)
    charges.mockResolvedValue({id: 'ch_example123', receipt_url: null})

    retrieve.mockResolvedValue({...checkout, created: hoursAgo(24)})
    await expect(
      caller.postCheckoutDetails({checkoutSessionId: sessionId}),
    ).resolves.toMatchObject({customer: {email: 'buyer@example.invalid'}})
    expect(charges).toHaveBeenCalledWith('ch_example123')

    jest.clearAllMocks()
    retrieve.mockResolvedValue({...checkout, created: hoursAgo(26)})
    await expect(
      caller.postCheckoutDetails({checkoutSessionId: sessionId}),
    ).rejects.toMatchObject({code: 'NOT_FOUND'})
    expect(customers).not.toHaveBeenCalled()
    expect(charges).not.toHaveBeenCalled()
  },
)

test.each(kinds)(
  'a %s checkout without a charge keeps the id out of the error',
  async (mode, details) => {
    retrieve.mockResolvedValue({
      id: sessionId,
      customer: customerId,
      mode,
      created: hoursAgo(0),
      ...details,
    })
    customers.mockResolvedValue({id: customerId, email: null})
    charges.mockResolvedValue(null)
    await expect(
      caller.postCheckoutDetails({checkoutSessionId: sessionId}),
    ).rejects.toThrow('no charge loaded for this checkout')
  },
)

test('postCheckoutDetails turns an unknown checkout into NOT_FOUND', async () => {
  retrieve.mockRejectedValue({code: 'resource_missing'})
  await expect(
    caller.postCheckoutDetails({checkoutSessionId: sessionId}),
  ).rejects.toMatchObject({code: 'NOT_FOUND'})
  expect(() => recentCheckout(null)).toThrow('Stripe resource not found')
})

test('valid checkout keeps the response projection', async () => {
  retrieve.mockResolvedValue({
    id: sessionId,
    created: hoursAgo(0),
    customer: {id: customerId, email: 'buyer@example.invalid'},
    amount_total: 2500,
    payment_status: 'paid',
  })
  customers.mockResolvedValue({
    id: customerId,
    name: 'Buyer',
    email: 'buyer@example.invalid',
    metadata: {private: true},
  })
  const result = await caller.checkoutSessionById({
    checkoutSessionId: sessionId,
  })
  expect(result.customer).not.toHaveProperty('metadata')
  const response = await api(sessionId)
  expect(response.status).toHaveBeenCalledWith(200)
  expect(response.json).toHaveBeenCalledWith({
    email: 'buyer@example.invalid',
    amount: 25,
    status: 'paid',
  })
})

test('API rejects missing or repeated query parameters', async () => {
  for (const input of [undefined, [sessionId, sessionId]]) {
    expect((await api(input)).status).toHaveBeenCalledWith(400)
  }
  expect(retrieve).not.toHaveBeenCalled()
})

async function subscriptionHttp(stripeCustomerId: string, userToken?: string) {
  const input = encodeURIComponent(JSON.stringify({json: {stripeCustomerId}}))
  const response = await fetchRequestHandler({
    endpoint: '/api/trpc',
    req: new Request(
      `https://example.invalid/api/trpc/forStripeCustomerId?input=${input}`,
    ),
    router: subscriptionDetailsRouter,
    createContext: () => ({userToken} as any),
  })
  const body = await response.json()
  return {
    status: response.status,
    code: body.error?.json?.data?.code,
    message: body.error?.json?.message,
    httpStatus: body.error?.json?.data?.httpStatus,
  }
}

test('real viewer resolution preserves anonymous HTTP 401 for well-formed ids', async () => {
  for (const stripeCustomerId of [customerId, 'cus_nonexistent123']) {
    expect(await subscriptionHttp(stripeCustomerId)).toEqual({
      status: 401,
      code: 'UNAUTHORIZED',
      message: 'UNAUTHORIZED',
      httpStatus: 401,
    })
  }
  expect(loadCurrentUser).not.toHaveBeenCalled()
  expect(loadUserAccounts).not.toHaveBeenCalled()
  expect(portal).not.toHaveBeenCalled()
  expect(customers).not.toHaveBeenCalled()
})

test('real ownership path gives the same HTTP 404 for existing non-owned and nonexistent ids', async () => {
  const existingNonOwned = 'cus_other123'
  // Model an existing customer which would succeed if authorization reached
  // Stripe. Neither this nor the missing id may reach the provider.
  portal.mockImplementation(async ({customer}: {customer: string}) => {
    if (customer === existingNonOwned)
      return {url: 'https://example.invalid/portal'}
    throw Object.assign(new Error('Missing customer'), {
      code: 'resource_missing',
    })
  })
  const existing = await subscriptionHttp(existingNonOwned, 'test-token')
  const missing = await subscriptionHttp('cus_nonexistent123', 'test-token')
  expect(existing).toEqual({
    status: 404,
    code: 'NOT_FOUND',
    message: 'NOT_FOUND',
    httpStatus: 404,
  })
  expect(missing).toEqual(existing)
  expect(loadCurrentUser).toHaveBeenCalledTimes(2)
  expect(loadCurrentUser).toHaveBeenCalledWith('test-token')
  expect(loadUserAccounts).toHaveBeenCalledTimes(2)
  expect(loadUserAccounts).toHaveBeenCalledWith({
    token: 'test-token',
    user_id: 1,
  })
  expect(portal).not.toHaveBeenCalled()
  expect(customers).not.toHaveBeenCalled()
})
