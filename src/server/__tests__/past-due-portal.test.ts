import {subscriptionDetailsRouter} from '../routers/subscription-detail'
import {stripe} from '@/utils/stripe'
import {logEvent} from '@/utils/structured-log'
import {loadCurrentUser, loadUserAccounts} from '@/lib/users'

jest.mock('@/utils/stripe', () => ({
  stripe: {
    customers: {retrieve: jest.fn()},
    billingPortal: {sessions: {create: jest.fn()}},
    subscriptions: {list: jest.fn()},
    invoices: {retrieveUpcoming: jest.fn()},
  },
}))
jest.mock('@/utils/structured-log', () => ({logEvent: jest.fn()}))
jest.mock('@/lib/users', () => ({
  loadCurrentUser: jest.fn(),
  loadUserAccounts: jest.fn(),
}))

const stripeCustomerId = 'cus_example123'
const caller = subscriptionDetailsRouter.createCaller({
  userToken: 'test-token',
} as any)
const create = stripe.billingPortal.sessions.create as jest.Mock
const list = stripe.subscriptions.list as jest.Mock

const MANAGE = 'bpc_managePastDue'
const CANCEL = 'bpc_cancelNow'
const back = 'https://egghead.example.invalid/user/membership'
const environment = {...process.env}

const plan = (status: string, more: Record<string, unknown> = {}) => ({
  id: `sub_${status}`,
  status,
  cancel_at: null,
  cancel_at_period_end: false,
  latest_invoice: {id: 'in_example'},
  items: {data: [{price: {product: {name: 'Pro'}}}]},
  ...more,
})
const has = (...plans: unknown[]) => list.mockResolvedValue({data: plans})
const defaultPage = {customer: stripeCustomerId, return_url: back}
const cancelFlow = (subscription: string) => ({
  flow_data: {
    type: 'subscription_cancel',
    subscription_cancel: {subscription},
    after_completion: {type: 'redirect', redirect: {return_url: back}},
  },
})

beforeEach(() => {
  jest.resetAllMocks()
  jest.spyOn(console, 'error').mockImplementation(() => {})
  jest.spyOn(console, 'log').mockImplementation(() => {})
  process.env.NEXT_PUBLIC_DEPLOYMENT_URL = 'https://egghead.example.invalid'
  process.env.STRIPE_PORTAL_MANAGE_PAST_DUE_ID = MANAGE
  process.env.STRIPE_PORTAL_CANCEL_NOW_ID = CANCEL
  ;(loadCurrentUser as jest.Mock).mockResolvedValue({id: 1})
  ;(loadUserAccounts as jest.Mock).mockResolvedValue([
    {stripe_customer_id: stripeCustomerId},
  ])
  ;(stripe.customers.retrieve as jest.Mock).mockResolvedValue({balance: 0})
  ;(stripe.invoices.retrieveUpcoming as jest.Mock).mockResolvedValue(null)
  create.mockResolvedValue({url: 'https://billing.example.invalid/page'})
})
afterAll(() => {
  process.env = environment
})

const past = plan('past_due')
const pages: [string, unknown[], object, string | null][] = [
  ['one past-due plan', [past], {configuration: MANAGE}, 'here'],
  ['an active plan', [plan('active')], {}, null],
  ['a trial', [plan('trialing')], {}, null],
  ['no plan', [], {}, null],
  [
    'a past-due plan that is set to end',
    [plan('past_due', {cancel_at_period_end: true})],
    {},
    null,
  ],
  [
    'a past-due plan with an end date',
    [plan('past_due', {cancel_at: 1798804800})],
    {},
    null,
  ],
  [
    'an active and a past-due plan',
    [plan('active'), past],
    {configuration: MANAGE},
    'support',
  ],
  [
    'a past-due plan and one that no longer runs',
    [plan('unpaid'), plan('incomplete'), past],
    {configuration: MANAGE},
    'here',
  ],
]
test.each(pages)('the page for %s', async (_name, plans, profile, cancel) => {
  has(...plans)
  const result = await caller.forStripeCustomerId({stripeCustomerId})
  expect(create.mock.calls).toEqual([[{...defaultPage, ...profile}]])
  expect(result.pastDueCancel ?? null).toBe(cancel)
})

test.each([
  [undefined, undefined],
  [MANAGE, undefined],
  [undefined, CANCEL],
  ['', ''],
  ['prod_wrong', CANCEL],
  [MANAGE, `${CANCEL} `],
])('without both profiles (%s, %s) nothing changes', async (manage, cancel) => {
  delete process.env.STRIPE_PORTAL_MANAGE_PAST_DUE_ID
  delete process.env.STRIPE_PORTAL_CANCEL_NOW_ID
  if (manage !== undefined)
    process.env.STRIPE_PORTAL_MANAGE_PAST_DUE_ID = manage
  if (cancel !== undefined) process.env.STRIPE_PORTAL_CANCEL_NOW_ID = cancel
  has(past)
  const result = await caller.forStripeCustomerId({stripeCustomerId})
  expect(result.pastDueCancel).toBeNull()
  await caller.cancelPastDue({stripeCustomerId})
  expect(create.mock.calls).toEqual([[defaultPage], [defaultPage]])
})

test.each([
  [
    'an id Stripe doesn’t know',
    {
      type: 'StripeInvalidRequestError',
      code: 'resource_missing',
      message: `No such configuration for ${stripeCustomerId}`,
    },
    {type: 'StripeInvalidRequestError', code: 'resource_missing'},
  ],
  [
    'an error without a code',
    {type: 'StripeConnectionError', code: undefined},
    {type: 'StripeConnectionError', code: 'none'},
  ],
  ['no error at all', undefined, {type: 'none', code: 'none'}],
])('%s still leaves them a page to pay on', async (_name, error, logged) => {
  has(past)
  create.mockRejectedValueOnce(error)
  const result = await caller.forStripeCustomerId({stripeCustomerId})
  expect(result.portalUrl).toBe('https://billing.example.invalid/page')
  expect(create.mock.calls).toEqual([
    [{...defaultPage, configuration: MANAGE}],
    [defaultPage],
  ])
  expect((logEvent as jest.Mock).mock.calls).toEqual([
    ['error', 'billing.past_due_page.fell_back', logged],
  ])
})

const cancels: [string, unknown[], object][] = [
  [
    'a past-due plan at once',
    [past],
    {configuration: CANCEL, ...cancelFlow('sub_past_due')},
  ],
  ['the billing page once the plan is paid', [plan('active')], {}],
  [
    'the billing page when it is set to end',
    [plan('past_due', {cancel_at_period_end: true})],
    {},
  ],
  ['the billing page when no plan runs', [plan('unpaid')], {}],
  [
    'the billing page, without cancel, with several plans',
    [plan('active'), past],
    {configuration: MANAGE},
  ],
]
test.each(cancels)('the cancel button opens %s', async (_name, plans, page) => {
  has(...plans)
  expect(await caller.cancelPastDue({stripeCustomerId})).toEqual({
    url: 'https://billing.example.invalid/page',
  })
  expect(create.mock.calls).toEqual([[{...defaultPage, ...page}]])
})

test('both read every plan of the customer, not only the first ten', async () => {
  has(past)
  await caller.forStripeCustomerId({stripeCustomerId})
  await caller.cancelPastDue({stripeCustomerId})
  const read = [{customer: stripeCustomerId, limit: 100}]
  expect(list.mock.calls).toEqual([read, read])
})

test('a cancel page that fails never becomes one that cancels later', async () => {
  has(past)
  create.mockRejectedValueOnce(new Error('provider unavailable'))
  await expect(caller.cancelPastDue({stripeCustomerId})).rejects.toMatchObject({
    code: 'INTERNAL_SERVER_ERROR',
  })
  expect(create).toHaveBeenCalledTimes(1)
})

// Rails gives an account's Stripe customer only to its owner. Everybody else on the
// team gets null, and that null is what stops them here.
test('somebody on a team can’t cancel the team’s plan', async () => {
  ;(loadUserAccounts as jest.Mock).mockResolvedValue([
    {
      stripe_customer_id: null,
      owner: {id: 2},
      members: [{id: 1}, {id: 2}],
      subscriptions: [{status: 'past_due'}],
    },
  ])
  has(past)
  await expect(caller.cancelPastDue({stripeCustomerId})).rejects.toMatchObject({
    code: 'NOT_FOUND',
  })
  await expect(
    caller.forStripeCustomerId({stripeCustomerId}),
  ).rejects.toMatchObject({code: 'NOT_FOUND'})
  expect(list).not.toHaveBeenCalled()
  expect(create).not.toHaveBeenCalled()
})

test('only the customer’s own member can cancel', async () => {
  await expect(
    caller.cancelPastDue({stripeCustomerId: 'cus_other123'}),
  ).rejects.toMatchObject({code: 'NOT_FOUND'})
  await expect(
    subscriptionDetailsRouter
      .createCaller({} as any)
      .cancelPastDue({stripeCustomerId}),
  ).rejects.toMatchObject({code: 'UNAUTHORIZED'})
  expect(list).not.toHaveBeenCalled()
  expect(create).not.toHaveBeenCalled()
})
