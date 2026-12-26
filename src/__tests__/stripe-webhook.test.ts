import webhook from '@/pages/api/stripe/webhook'
import {processLifetimePurchase} from '@/inngest/utils/stripe-webhook-utils'
import {logEvent} from '@/utils/structured-log'

const mockSend = jest.fn()
const mockEvent = jest.fn()
const mockSubscription = jest.fn()

jest.mock('micro', () => ({buffer: async () => 'body'}))
jest.mock('mixpanel', () => ({
  init: () => ({track: jest.fn(), people: {set: jest.fn()}}),
}))
jest.mock('@/lib/logging', () => ({withPagesApiLogging: (run: unknown) => run}))
jest.mock('@/utils/structured-log', () => ({logEvent: jest.fn()}))
jest.mock('@/utils/stripe', () => ({
  stripe: {
    webhooks: {constructEvent: (...args: unknown[]) => mockEvent(...args)},
    subscriptions: {
      retrieve: (...args: unknown[]) => mockSubscription(...args),
    },
  },
}))
jest.mock('@/inngest/inngest.server', () => ({
  inngest: {send: (...args: unknown[]) => mockSend(...args)},
}))
jest.mock('@/inngest/utils/lifetime-helpers', () => {
  process.env.STRIPE_LIFETIME_MEMBERSHIP_PRICE_ID = 'price_lifetime'
  return jest.requireActual('@/inngest/utils/lifetime-helpers')
})

const checkout = {
  id: 'cs_1',
  object: 'checkout.session',
  mode: 'payment',
  status: 'complete',
  customer: null,
  customer_details: {
    email: 'ada@example.com',
    name: 'Ada Buyer',
    address: null,
    phone: null,
    tax_exempt: 'none',
    tax_ids: [],
  },
  amount_total: 25000,
  payment_intent: 'pi_1',
}
const event = (object: unknown, type = 'checkout.session.completed') => ({
  id: 'evt_1',
  object: 'event',
  api_version: '2020-08-27',
  created: 1750000000,
  type,
  data: {object},
})

const post = async () => {
  const res: any = {statusCode: 0, body: ''}
  res.status = (code: number) => ((res.statusCode = code), res)
  res.send = (body: string) => ((res.body = body), res)
  await (webhook as any)({method: 'POST', headers: {}}, res)
  return res
}

beforeEach(() => {
  for (const level of ['info', 'warn', 'error'] as const)
    jest.spyOn(console, level).mockImplementation(() => {})
  for (const mock of [mockSend, mockEvent, mockSubscription]) mock.mockReset()
  ;(logEvent as jest.Mock).mockReset()
  mockEvent.mockReturnValue(event(checkout))
  mockSend.mockResolvedValue({ids: ['1']})
})
afterEach(() => jest.restoreAllMocks())

test('hands a checkout over', async () => {
  expect((await post()).statusCode).toBe(200)
  expect(mockSend.mock.calls).toEqual([
    [{name: 'stripe/webhook-event', data: {event: event(checkout)}}],
  ])
  expect(logEvent).not.toHaveBeenCalled()
})

test.each([
  {customer_details: {...checkout.customer_details, name: null}},
  {
    customer_details: {
      email: null,
      name: null,
      address: null,
      phone: null,
      tax_exempt: null,
      tax_ids: null,
    },
  },
  {customer_details: null},
  {customer_details: {...checkout.customer_details, email: 'jörg@example.com'}},
  {amount_total: null, status: null, payment_intent: null},
])('hands over one that looks different: %j', async (other) => {
  mockEvent.mockReturnValue(event({...checkout, ...other}))
  expect((await post()).statusCode).toBe(200)
  expect(mockSend.mock.calls[0][0].data.event.data.object).toEqual({
    ...checkout,
    ...other,
  })
})

test("asks Stripe to send it again when that doesn't work", async () => {
  mockSend.mockRejectedValue(new Error('down, about ada@example.com'))
  const res = await post()
  expect(res.statusCode).toBe(500)
  expect(res.body).toBe('Try again')
  expect((logEvent as jest.Mock).mock.calls).toEqual([
    [
      'error',
      'stripe_checkout_not_handed_over',
      {stripe_event_id: 'evt_1', reason: 'Error'},
    ],
  ])
})

test('also when the checkout is nothing we can read', async () => {
  mockEvent.mockReturnValue(event({...checkout, id: 1}))
  expect((await post()).statusCode).toBe(500)
  expect(logEvent).toHaveBeenCalledTimes(1)
  expect(mockSend).not.toHaveBeenCalled()
})

// Those are counted elsewhere, once for each time that Stripe sends them.
test('never for another event', async () => {
  mockEvent.mockReturnValue(
    event({id: 'sub_1', customer: 'cus_1'}, 'customer.subscription.deleted'),
  )
  mockSubscription.mockRejectedValue(new Error('down'))
  expect((await post()).statusCode).toBe(200)
})

test('a request that is not from Stripe stays refused', async () => {
  mockEvent.mockImplementation(() => {
    throw new Error('No signatures found')
  })
  expect((await post()).statusCode).toBe(400)
  expect(mockSend).not.toHaveBeenCalled()
})

test('the same lifetime order has the same id each time', async () => {
  const sent: any[] = []
  const order: any = {
    ...checkout,
    customer: {id: 'cus_1', object: 'customer', email: 'ada@example.com'},
    payment_intent: {id: 'pi_1', charges: {data: [{id: 'ch_1'}]}},
    line_items: {data: [{price: {id: 'price_lifetime'}}]},
  }
  await processLifetimePurchase(order, event(order), {
    run: async (_name: string, task: () => unknown) => task(),
    sendEvent: async (_name: string, purchase: unknown) =>
      void sent.push(purchase),
  })
  expect(sent).toMatchObject([
    {id: 'lifetime-purchase-cs_1', name: 'commerce/lifetime-purchase'},
  ])
})
