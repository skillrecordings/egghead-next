import {NonRetriableError} from 'inngest'
import {lifetimePurchase} from '@/inngest/functions/lifetime-purchase'
import {sendSpecificProductEmail} from '@/inngest/functions/send-specific-product-email'
import {sendWorkshopPurchaseSlackNotification} from '@/inngest/functions/send-workshop-purchase-slack-notification'
import {stripeWebhookCheckoutSessionCompleted} from '@/inngest/functions/stripe-webhook-handlers'
import {logEvent} from '@/utils/structured-log'

const mockCheckout = jest.fn()
const mockCustomer = jest.fn()
const mockPlan = jest.fn()
const mockCancel = jest.fn()
const mockRails = jest.fn()
const mockMail = jest.fn()
const mockSlack = jest.fn()
const mockStore = {get: jest.fn(), set: jest.fn()}
let mockHasStore = true

jest.mock('@/utils/stripe', () => ({
  stripe: {
    checkout: {sessions: {retrieve: (id: string) => mockCheckout(id)}},
    customers: {retrieve: (id: string) => mockCustomer(id)},
    charges: {retrieve: async () => ({amount: 25000})},
    subscriptions: {
      retrieve: (id: string) => mockPlan(id),
      cancel: (...args: unknown[]) => mockCancel(...args),
    },
  },
}))
jest.mock('axios', () => ({
  create: () => ({post: (...args: unknown[]) => mockRails(...args)}),
}))
jest.mock('@/lib/upstash-redis', () => ({
  getRedis: () => (mockHasStore ? mockStore : null),
}))
jest.mock('@/lib/feature-flags', () => ({
  getFeatureFlag: async () => ({productId: 'prod_1'}),
}))
jest.mock('@/lib/slack', () => ({
  postToSlack: (...args: unknown[]) => mockSlack(...args),
}))
jest.mock('@/utils/send-an-email', () => ({
  sendAnEmail: (...args: unknown[]) => mockMail(...args),
}))
jest.mock('@/emails/specific-product-email', () => jest.fn())
jest.mock('@/emails/lifetime-promo-email', () => ({
  LifetimePromoEmail: jest.fn(),
}))
jest.mock('@/utils/structured-log', () => ({logEvent: jest.fn()}))
jest.mock('@/inngest/inngest.server', () => ({
  inngest: {
    createFunction: (config: any, _trigger: unknown, run: unknown) => ({
      run,
      onFailure: config.onFailure,
    }),
  },
}))
jest.mock('@/inngest/utils/lifetime-helpers', () => {
  process.env.STRIPE_LIFETIME_MEMBERSHIP_PRICE_ID = 'price_lifetime'
  return jest.requireActual('@/inngest/utils/lifetime-helpers')
})

const FINISHED_AT = 1750000000
const FOUR_DAYS = 4 * 24 * 3600
const customer = {
  id: 'cus_1',
  object: 'customer',
  email: 'ada@example.com',
  name: 'Ada',
}
const checkout = {
  id: 'cs_1',
  mode: 'payment',
  payment_status: 'paid',
  amount_total: 25000,
  created: FINISHED_AT - 20 * 3600,
  customer,
  customer_details: {email: 'ada@example.com', name: 'Ada'},
  payment_intent: {
    id: 'pi_1',
    charges: {data: [{id: 'ch_1', refunded: false}]},
  },
  line_items: {data: [{price: {id: 'price_lifetime', product: 'prod_life'}}]},
}

let store: Map<string, unknown>
let did: string[]
let sent: any[]
const step = {
  run: async (name: string, task: () => unknown) => {
    if (did.includes(name)) throw new Error(`two steps are called ${name}`)
    did.push(name)
    const result = await task()
    return result === undefined ? null : JSON.parse(JSON.stringify(result))
  },
  sleep: async () => {},
  sendEvent: async (_name: string, event: unknown) => void sent.push(event),
}
const run = (job: any, event: unknown) => {
  did = []
  return job.run({event, step})
}
const stripeEvent = {
  id: 'evt_1',
  type: 'checkout.session.completed',
  created: FINISHED_AT,
  data: {object: {id: 'cs_1', mode: 'payment', amount_total: 25000}},
}
/** What Stripe's webhook starts. Each time it comes, it's a new event. */
let clock = 1000
const buy = async () => {
  sent = []
  await run(stripeWebhookCheckoutSessionCompleted, {data: {event: stripeEvent}})
  return sent.map((event) => ({...event, ts: clock++}))
}
const buyLifetime = async () => {
  const [event] = await buy()
  await run(lifetimePurchase, event)
  return event
}
const logged = () => (logEvent as jest.Mock).mock.calls

let plans: Record<string, {created: number; status?: string}>
beforeEach(() => {
  store = new Map()
  mockHasStore = true
  plans = {}
  jest.spyOn(console, 'log').mockImplementation(() => {})
  for (const mock of [
    mockCheckout,
    mockCustomer,
    mockPlan,
    mockCancel,
    mockRails,
    mockMail,
    mockSlack,
    mockStore.get,
    mockStore.set,
    logEvent as jest.Mock,
  ])
    mock.mockReset()
  mockCheckout.mockResolvedValue(checkout)
  mockCustomer.mockResolvedValue(customer)
  mockMail.mockResolvedValue({ErrorCode: 0})
  mockSlack.mockResolvedValue({ok: true})
  mockStore.get.mockImplementation(async (key) => store.get(key) ?? null)
  mockStore.set.mockImplementation(async (key, value) => {
    store.set(key, value)
  })
  mockPlan.mockImplementation(async (id) => {
    if (!plans[id])
      throw Object.assign(new Error(id), {code: 'resource_missing'})
    return {id, status: 'active', ...plans[id]}
  })
  mockCancel.mockImplementation(async (id) => {
    plans[id].status = 'canceled'
    return {id}
  })
  // Rails names them for as long as it doesn't know better.
  mockRails.mockImplementation(async () => ({
    data: {
      user: {id: 7, email: 'ada@example.com'},
      active_subscription_stripe_ids: Object.keys(plans),
      is_new_user: false,
    },
  }))
})
afterEach(() => jest.restoreAllMocks())

const cancelled = () => mockCancel.mock.calls.map(([id]) => id)

describe('a lifetime order', () => {
  test('ends the plans that somebody had before it', async () => {
    // The second one is from while the checkout was open.
    plans = {
      sub_old: {created: FINISHED_AT - 9e6},
      sub_meanwhile: {created: FINISHED_AT - 60},
    }
    await buyLifetime()
    expect(mockCancel.mock.calls).toEqual([
      ['sub_old', {prorate: true}],
      ['sub_meanwhile', {prorate: true}],
    ])
    expect(logged()).toEqual([])
    expect(mockMail).toHaveBeenCalledTimes(1)
  })

  test('leaves a newer plan alone, and somebody is told', async () => {
    plans = {
      sub_old: {created: FINISHED_AT - 9e6},
      sub_new: {created: FINISHED_AT + 3600},
    }
    await buyLifetime()
    expect(cancelled()).toEqual(['sub_old'])
    expect(logged()).toEqual([
      ['warn', 'lifetime_purchase_newer_plan', {stripe_event_id: 'evt_1'}],
    ])
  })

  test('ends no plan if it is not known when it was made', async () => {
    plans = {sub_old: {created: FINISHED_AT - 9e6}}
    const [event] = await buy()
    delete event.data.orderedAt
    await run(lifetimePurchase, event)
    expect(cancelled()).toEqual([])
    expect(logged()).toHaveLength(1)
  })

  test('finishes what is left when it comes again', async () => {
    plans = {
      sub_1: {created: FINISHED_AT - 9e6},
      sub_2: {created: FINISHED_AT - 9e6},
    }
    mockCancel.mockImplementationOnce(async (id) => {
      plans[id].status = 'canceled'
    })
    mockCancel.mockRejectedValueOnce(new Error('down'))
    await expect(buyLifetime()).rejects.toThrow('down')
    expect(mockMail).not.toHaveBeenCalled()
    await buyLifetime()
    expect(cancelled()).toEqual(['sub_1', 'sub_2', 'sub_2'])
    expect(mockMail).toHaveBeenCalledTimes(1)
  })

  test('takes a plan that Stripe does not know as ended', async () => {
    mockRails.mockResolvedValue({
      data: {
        user: {id: 7, email: 'ada@example.com'},
        active_subscription_stripe_ids: ['sub_gift_not_in_stripe_1'],
        is_new_user: false,
      },
    })
    await buyLifetime()
    expect(mockCancel).not.toHaveBeenCalled()
    expect(mockMail).toHaveBeenCalledTimes(1)
  })

  test.each(['canceled', 'incomplete_expired'])(
    'leaves a plan that is over: %s',
    async (status) => {
      plans = {
        sub_over: {created: 1, status},
        sub_over_new: {created: FINISHED_AT + 3600, status},
      }
      await buyLifetime()
      expect(mockCancel).not.toHaveBeenCalled()
      expect(logged()).toEqual([])
      expect(mockMail).toHaveBeenCalledTimes(1)
    },
  )

  test.each(['past_due', 'unpaid', 'incomplete', 'trialing', 'paused'])(
    'ends an older plan that is %s',
    async (status) => {
      plans = {sub_old: {created: 1, status}}
      await buyLifetime()
      expect(cancelled()).toEqual(['sub_old'])
    },
  )

  test('is tried again when Stripe is down', async () => {
    plans = {sub_1: {created: 1}}
    mockPlan.mockRejectedValue(new Error('down'))
    await expect(buyLifetime()).rejects.toThrow('down')
    expect(store.size).toBe(0)
  })

  test('does nothing the second time', async () => {
    await buyLifetime()
    plans = {sub_new: {created: FINISHED_AT + 3600}}
    await buyLifetime()
    expect(mockRails).toHaveBeenCalledTimes(1)
    expect(mockMail).toHaveBeenCalledTimes(1)
  })

  test.each([
    ['no_customer', {customer: null}],
    ['no_email', {customer: {...customer, email: null}}],
  ])('tells somebody at once: %s', async (reason, given) => {
    mockCheckout.mockResolvedValue({...checkout, ...given})
    expect(await buy()).toEqual([])
    expect(logged()).toEqual([
      [
        'error',
        'lifetime_purchase_failed',
        {reason, amount_total: 25000, stripe_event_id: 'evt_1'},
      ],
    ])
  })

  test('tells somebody when its job fails for good', async () => {
    const [event] = await buy()
    await (lifetimePurchase as any).onFailure({
      event: {data: {event, error: {message: 'ada@example.com'}}},
      error: new Error('ada@example.com'),
      step,
    })
    expect(logged()).toEqual([
      [
        'error',
        'lifetime_purchase_failed',
        {reason: 'job_failed', amount_total: 25000, stripe_event_id: 'evt_1'},
      ],
    ])
  })
})

describe.each([
  ['workshop-email', sendSpecificProductEmail, mockMail],
  ['workshop-slack', sendWorkshopPurchaseSlackNotification, mockSlack],
  ['lifetime', lifetimePurchase, mockMail],
])('the job %s', (name, job, mock) => {
  const event = async () => {
    if (name !== 'lifetime')
      mockCheckout.mockResolvedValue({
        ...checkout,
        line_items: {
          data: [{price: {id: 'price_1', product: {id: 'prod_1', name: 'W'}}}],
        },
      })
    return (await buy())[0]
  }
  beforeEach(() => {
    process.env.SLACK_JOHN_SALES_CHANNEL_ID = 'C1'
  })

  test('is done once for an order that comes twice', async () => {
    await run(job, await event())
    await run(job, await event())
    expect(mock).toHaveBeenCalledTimes(1)
    expect(logged()).toEqual([
      ['info', 'order_done_before', {job: name, stripe_event_id: 'evt_1'}],
    ])
  })

  test('remembers the order for four days, and nobody', async () => {
    const given = await event()
    await run(job, given)
    expect(mockStore.set.mock.calls).toEqual([
      [`order-done:${name}:cs_1`, given.ts, {ex: FOUR_DAYS}],
    ])
  })

  // Running it again at Inngest is somebody's own wish.
  test('is done again for the very same event', async () => {
    const given = await event()
    await run(job, given)
    await run(job, given)
    expect(mock).toHaveBeenCalledTimes(2)
  })

  test('is done again when it failed before', async () => {
    mock.mockRejectedValueOnce(new Error('down'))
    await expect(run(job, await event())).rejects.toThrow('down')
    expect(store.size).toBe(0)
    await run(job, await event())
    expect(mock).toHaveBeenCalledTimes(2)
  })

  test('goes ahead when the store is down', async () => {
    mockStore.get.mockRejectedValue(new Error('about cs_1'))
    mockStore.set.mockRejectedValue(new Error('about cs_1'))
    await run(job, await event())
    expect(mock).toHaveBeenCalledTimes(1)
    expect(logged()).toEqual([
      ['warn', 'order_done_store_failed', {job: name, reason: 'Error'}],
      ['warn', 'order_done_store_failed', {job: name, reason: 'Error'}],
    ])
  })

  test('goes ahead without a store', async () => {
    mockHasStore = false
    await run(job, await event())
    expect(mock).toHaveBeenCalledTimes(1)
    const line = {job: name, reason: 'not_configured'}
    expect(logged()).toEqual([
      ['warn', 'order_done_store_failed', line],
      ['warn', 'order_done_store_failed', line],
    ])
  })
})

test('the jobs for one order each have their own mark', async () => {
  mockCheckout.mockResolvedValue({
    ...checkout,
    line_items: {
      data: [{price: {id: 'price_1', product: {id: 'prod_1', name: 'W'}}}],
    },
  })
  const [event] = await buy()
  await run(sendSpecificProductEmail, event)
  await run(sendWorkshopPurchaseSlackNotification, {...event, ts: clock++})
  expect(mockMail).toHaveBeenCalledTimes(1)
  expect(mockSlack).toHaveBeenCalledTimes(1)
})

describe.each([
  ['workshop-email', sendSpecificProductEmail],
  ['lifetime', lifetimePurchase],
])('the email of the job %s', (name, job) => {
  const event = async () => {
    if (name !== 'lifetime')
      mockCheckout.mockResolvedValue({
        ...checkout,
        line_items: {
          data: [{price: {id: 'price_1', product: {id: 'prod_1', name: 'W'}}}],
        },
      })
    return (await buy())[0]
  }

  test.each([300, 406])('is not done when refused: %s', async (ErrorCode) => {
    mockMail.mockResolvedValue({ErrorCode, Message: 'about ada@example.com'})
    const failure = await run(job, await event()).catch((e: unknown) => e)
    expect(failure).toBeInstanceOf(NonRetriableError)
    expect(failure.message).toBe(`Postmark answered ${ErrorCode}`)
    expect(store.size).toBe(0)
  })

  test.each([{ErrorCode: 100}, {}, null])(
    'is tried again after any other answer: %j',
    async (answer) => {
      mockMail.mockResolvedValueOnce(answer)
      const given = await event()
      const failure = await run(job, given).catch((e: unknown) => e)
      expect(failure).toBeInstanceOf(Error)
      expect(failure).not.toBeInstanceOf(NonRetriableError)
      expect(store.size).toBe(0)
      await run(job, given)
      expect(store.size).toBe(1)
    },
  )
})
