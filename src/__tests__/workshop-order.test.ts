import {NonRetriableError} from 'inngest'
import {stripeWebhookCheckoutSessionCompleted} from '@/inngest/functions/stripe-webhook-handlers'
import {sendSpecificProductEmail} from '@/inngest/functions/send-specific-product-email'
import {logEvent} from '@/utils/structured-log'

const mockCheckout = jest.fn()
const mockFlag = jest.fn()
const mockSend = jest.fn()

jest.mock('@/utils/stripe', () => ({
  stripe: {
    checkout: {
      sessions: {retrieve: (...args: unknown[]) => mockCheckout(...args)},
    },
  },
}))
jest.mock('@/lib/feature-flags', () => ({
  getFeatureFlag: (...args: unknown[]) => mockFlag(...args),
}))
jest.mock('@/utils/send-an-email', () => ({
  sendAnEmail: (...args: unknown[]) => mockSend(...args),
}))
jest.mock('@/emails/specific-product-email', () => jest.fn())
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

const NEW_WORKSHOP = 'prod_new'
const charge = {id: 'ch_1', refunded: false, amount_refunded: 0}
const order = {
  id: 'cs_1',
  mode: 'payment',
  payment_status: 'paid',
  payment_link: 'plink_1',
  amount_total: 25000,
  customer: null,
  customer_details: {email: 'ada@example.com', name: 'Ada Buyer'},
  payment_intent: {id: 'pi_1', charges: {data: [charge]}},
  line_items: {
    data: [
      {
        description: 'Line name',
        price: {id: 'price_1', product: {id: NEW_WORKSHOP, name: 'A Workshop'}},
      },
    ],
  },
}
const withPrice = (price: unknown) => ({
  ...order,
  line_items: {data: [{description: 'Line name', price}]},
})
const refunded = {
  ...order,
  payment_intent: {
    id: 'pi_1',
    charges: {data: [{...charge, refunded: true, amount_refunded: 25000}]},
  },
}

/** What Inngest does: tries a step four times, then gives the handler its error. */
let did: string[]
let sent: any[]
let minutes: number
const step = {
  run: async (name: string, task: () => unknown) => {
    if (did.includes(name)) throw new Error(`two steps are called ${name}`)
    did.push(name)
    for (let attempt = 1; ; attempt++) {
      try {
        const result = await task()
        // It only keeps what JSON can.
        return result === undefined ? null : JSON.parse(JSON.stringify(result))
      } catch (error) {
        if (attempt === 4 || error instanceof NonRetriableError) throw error
      }
    }
  },
  sleep: async (name: string, time: string) => {
    if (did.includes(name)) throw new Error(`two steps are called ${name}`)
    did.push(name)
    const [, amount, unit] = /^(\d+)([mh])$/.exec(time) as RegExpExecArray
    minutes += Number(amount) * (unit === 'h' ? 60 : 1)
  },
  sendEvent: async (_name: string, event: unknown) => void sent.push(event),
}

const stripeEvent = {
  id: 'evt_1',
  type: 'checkout.session.completed',
  data: {object: {id: 'cs_1', mode: 'payment', amount_total: 25000}},
}
const job = stripeWebhookCheckoutSessionCompleted as any
const emailJob = sendSpecificProductEmail as any
const buy = () => job.run({event: {data: {event: stripeEvent}}, step})

/** The workshop's settings, and from which minute on they're there. */
const setting = (value: unknown, from = 0) =>
  mockFlag.mockImplementation(async (key: string) =>
    key === 'featureFlagSoftwareFactoryWorkshopSale' && minutes >= from
      ? value
      : undefined,
  )
const alerts = () =>
  (logEvent as jest.Mock).mock.calls.filter(([level]) => level === 'error')
const alert = (reason: string, more = {}) => [
  'error',
  'workshop_purchase_unmatched',
  {
    reason,
    product_id: NEW_WORKSHOP,
    amount_total: 25000,
    stripe_event_id: 'evt_1',
    ...more,
  },
]
const DAY = 24 * 60

beforeEach(() => {
  did = []
  sent = []
  minutes = 0
  for (const mock of [mockCheckout, mockFlag, mockSend]) mock.mockReset()
  ;(logEvent as jest.Mock).mockReset()
  mockCheckout.mockResolvedValue(order)
  mockSend.mockResolvedValue({ErrorCode: 0, Message: 'OK'})
  setting({productId: NEW_WORKSHOP})
})

describe('a workshop order', () => {
  test('gets its email at once', async () => {
    await buy()
    expect(sent).toEqual([
      {
        id: 'workshop-purchase-cs_1',
        name: 'commerce/specific-product-purchase',
        data: {
          provider: 'stripe',
          checkoutSessionId: 'cs_1',
          productId: NEW_WORKSHOP,
          productName: 'A Workshop',
          priceId: 'price_1',
          customerId: 'email:ada@example.com',
          stripeChargeIdentifier: 'ch_1',
          customerEmail: 'ada@example.com',
          stripeEventId: 'evt_1',
          amountTotal: 25000,
        },
      },
    ])
    expect(minutes).toBe(0)
    expect(logEvent).not.toHaveBeenCalled()
    expect(mockCheckout).toHaveBeenCalledTimes(1)
  })

  test('is found by any of its lines', async () => {
    mockCheckout.mockResolvedValue({
      ...order,
      line_items: {
        data: [
          {price: null},
          {price: {id: 'price_0', product: {id: 'prod_other', name: 'Other'}}},
          ...order.line_items.data,
        ],
      },
    })
    await buy()
    expect(sent[0].data).toMatchObject({
      productId: NEW_WORKSHOP,
      productName: 'A Workshop',
      priceId: 'price_1',
    })
  })

  test('has the name on the order if the product has none', async () => {
    mockCheckout.mockResolvedValue(
      withPrice({id: 'price_1', product: {id: NEW_WORKSHOP, deleted: true}}),
    )
    await buy()
    expect(sent[0].data.productName).toBe('Line name')
  })
})

describe('a workshop order with something missing', () => {
  test('gets no email when it was refunded before the first look', async () => {
    mockCheckout.mockResolvedValue(refunded)
    await buy()
    expect(sent).toEqual([])
    expect(minutes).toBe(0)
    expect(logEvent).not.toHaveBeenCalled()
  })

  test('gets it after a refund of only a part', async () => {
    mockCheckout.mockResolvedValue({
      ...order,
      payment_intent: {charges: {data: [{...charge, amount_refunded: 100}]}},
    })
    await buy()
    expect(sent).toHaveLength(1)
  })

  test("needs no buyer's name", async () => {
    mockCheckout.mockResolvedValue({
      ...order,
      customer: {id: 'cus_1', object: 'customer', email: null, name: null},
      customer_details: {email: 'ada@example.com', name: null},
    })
    await buy()
    did = []
    await emailJob.run({event: {data: sent[0].data}, step})
    expect(mockSend.mock.calls[0][0].To).toBe('ada@example.com')
  })

  test('fails, and is told about, without a customer or an address', async () => {
    mockCheckout.mockResolvedValue({
      ...order,
      customer_details: {email: null, name: null},
    })
    const error = await buy().catch((error: unknown) => error)
    // Inngest doesn't try that again. It calls onFailure, see below.
    expect(error).toBeInstanceOf(NonRetriableError)
    expect(sent).toEqual([])
  })

  test('fails in the email job when only the address is missing', async () => {
    mockCheckout.mockResolvedValue({
      ...order,
      customer: {id: 'cus_1', object: 'customer', email: null},
      customer_details: {email: null, name: null},
    })
    await buy()
    did = []
    await expect(
      emailJob.run({event: {data: sent[0].data}, step}),
    ).rejects.toBeInstanceOf(NonRetriableError)
    expect(mockSend).not.toHaveBeenCalled()
  })
})

describe('an order that matches no workshop', () => {
  test.each([2, 7])(
    'gets its email %s minutes later without an alert',
    async (from) => {
      setting({productId: NEW_WORKSHOP}, from)
      await buy()
      expect(minutes).toBe(from)
      expect(sent).toHaveLength(1)
      expect(logEvent).not.toHaveBeenCalled()
    },
  )

  test('is told about once, and still gets its email that day', async () => {
    setting({productId: NEW_WORKSHOP}, 5 * 60)
    await buy()
    expect(alerts()).toEqual([alert('no_match')])
    expect(minutes).toBeGreaterThanOrEqual(5 * 60)
    expect(sent).toHaveLength(1)
    expect(logEvent).toHaveBeenLastCalledWith(
      'info',
      'workshop_purchase_matched_late',
      {product_id: NEW_WORKSHOP, stripe_event_id: 'evt_1'},
    )
  })

  test('is told about after seven minutes', async () => {
    let at: number | undefined
    ;(logEvent as jest.Mock).mockImplementation(() => void (at ??= minutes))
    setting(undefined)
    await buy()
    expect(at).toBe(7)
  })

  test('is given up after a day, less and less often', async () => {
    const looks: number[] = []
    mockFlag.mockImplementation(async () => {
      if (looks[looks.length - 1] !== minutes) looks.push(minutes)
    })
    await buy()
    const waits = looks.slice(1).map((look, i) => look - looks[i])
    expect(waits).toEqual([...waits].sort((a, b) => a - b))
    expect(minutes).toBeGreaterThan(DAY - 60)
    expect(minutes).toBeLessThanOrEqual(DAY)
    expect(alerts()).toEqual([alert('no_match')])
    expect(sent).toEqual([])
  })

  test("gets no late email once it's refunded", async () => {
    setting({productId: NEW_WORKSHOP}, 2)
    mockCheckout.mockResolvedValueOnce(order).mockResolvedValue(refunded)
    await buy()
    expect(sent).toEqual([])
    expect(minutes).toBe(2)
    expect(logEvent).not.toHaveBeenCalled()
  })

  test('gets it after a refund of only a part', async () => {
    setting({productId: NEW_WORKSHOP}, 2)
    mockCheckout.mockResolvedValueOnce(order).mockResolvedValue({
      ...order,
      payment_intent: {
        charges: {data: [{...charge, amount_refunded: 100}]},
      },
    })
    await buy()
    expect(sent).toHaveLength(1)
  })

  test('never says who bought it', async () => {
    setting(undefined)
    await buy()
    const logged = JSON.stringify((logEvent as jest.Mock).mock.calls)
    expect(logged).toContain('evt_1')
    for (const value of ['ada', 'Ada', 'cs_1', 'ch_1', 'pi_1'])
      expect(logged).not.toContain(value)
  })
})

describe('the settings', () => {
  test.each([
    {productId: NEW_WORKSHOP, isSaleLive: false},
    {productId: NEW_WORKSHOP, workshopPrice: 250},
  ])('need no more than the product: %j', async (value) => {
    setting(value)
    await buy()
    expect(sent).toHaveLength(1)
    expect(minutes).toBe(0)
  })

  test.each([{product: NEW_WORKSHOP}, {productId: 1}, 'text', [1]])(
    'have their own reason when nobody can read them: %j',
    async (value) => {
      setting(value)
      await buy()
      expect(alerts()).toEqual([alert('settings_unreadable')])
    },
  )

  test('that are off or empty just match nothing', async () => {
    mockFlag.mockImplementation(async (key: string) =>
      key.includes('Cursor') ? false : key.includes('Codex') ? null : undefined,
    )
    await buy()
    expect(alerts()).toEqual([alert('no_match')])
  })

  test('are asked for again when that fails', async () => {
    mockFlag
      .mockRejectedValueOnce(new Error('down'))
      .mockResolvedValue({productId: NEW_WORKSHOP})
    await buy()
    expect(sent).toHaveLength(1)
    expect(minutes).toBe(0)
  })

  test('that stay away for minutes only delay the email', async () => {
    mockFlag.mockImplementation(async () => {
      if (minutes < 60) throw new Error('down')
      return {productId: NEW_WORKSHOP}
    })
    await buy()
    expect(alerts()).toEqual([alert('settings_unreadable')])
    expect(sent).toHaveLength(1)
  })
})

describe('other orders', () => {
  test.each([
    ['a membership', {...order, mode: 'subscription'}],
    [
      'lifetime',
      {
        ...withPrice({id: 'price_lifetime', product: {id: 'prod_life'}}),
        customer: {id: 'cus_1', object: 'customer', email: 'ada@example.com'},
      },
    ],
  ])('leaves %s alone', async (_name, given) => {
    mockCheckout.mockResolvedValue(given)
    setting(undefined)
    await buy()
    expect(mockFlag).not.toHaveBeenCalled()
    expect(logEvent).not.toHaveBeenCalled()
    expect(minutes).toBe(0)
  })

  test.each([
    [
      'no_charge',
      {
        ...order,
        amount_total: 0,
        payment_status: 'no_payment_required',
        payment_intent: null,
      },
      {amount_total: 0},
    ],
    ['unpaid', {...order, payment_status: 'unpaid'}, {}],
    [
      'no_charge',
      {...order, payment_intent: {id: 'pi_1', charges: {data: []}}},
      {},
    ],
  ])('tells us at once: %s', async (reason, given, more) => {
    mockCheckout.mockResolvedValue(given)
    await buy()
    expect(alerts()).toEqual([alert(reason, more)])
    expect(sent).toEqual([])
    expect(minutes).toBe(0)
  })
})

describe('a job that fails for good', () => {
  const failed = (data: unknown) => ({
    event: {data: {event: {data}, error: {message: 'ada@example.com'}}},
    error: new Error('ada@example.com'),
    step,
  })

  test('is told about', async () => {
    await job.onFailure(failed({event: stripeEvent}))
    expect(alerts()).toEqual([alert('job_failed', {product_id: undefined})])
  })

  test("isn't for a membership, which it does nothing for", async () => {
    await job.onFailure(
      failed({
        event: {
          ...stripeEvent,
          data: {object: {...stripeEvent.data.object, mode: 'subscription'}},
        },
      }),
    )
    expect(logEvent).not.toHaveBeenCalled()
  })

  test('is told about when it was the email', async () => {
    await buy()
    await emailJob.onFailure(failed(sent[0].data))
    expect(alerts()).toEqual([alert('email_failed')])
  })
})

describe('the email', () => {
  const email = async () => {
    await buy()
    did = []
    return emailJob.run({event: {data: sent[0].data}, step})
  }

  test('goes out once', async () => {
    await email()
    expect(mockSend).toHaveBeenCalledTimes(1)
    expect(mockSend.mock.calls[0][0]).toMatchObject({
      To: 'ada@example.com',
      componentProps: {
        productName: 'A Workshop',
        stripeChargeIdentifier: 'ch_1',
      },
    })
  })

  test('goes to any address that Stripe took', async () => {
    mockCheckout.mockResolvedValue({
      ...order,
      customer_details: {email: 'jörg@example.com', name: null},
    })
    await email()
    expect(mockSend.mock.calls[0][0].To).toBe('jörg@example.com')
  })

  test('goes out for an order from before this', async () => {
    await buy()
    did = []
    const {stripeEventId, amountTotal, ...before} = sent[0].data
    await emailJob.run({event: {data: before}, step})
    expect(mockSend).toHaveBeenCalledTimes(1)
  })

  test('is tried again when Postmark has trouble', async () => {
    mockSend.mockResolvedValueOnce({ErrorCode: 100, Message: 'Maintenance'})
    await email()
    expect(mockSend).toHaveBeenCalledTimes(2)
  })

  // Bad address, and one that bounced before.
  test.each([300, 406])('is not when it refuses with %s', async (ErrorCode) => {
    mockSend.mockResolvedValue({ErrorCode, Message: 'about ada@example.com'})
    await expect(email()).rejects.toThrow(`Postmark answered ${ErrorCode}`)
    expect(mockSend).toHaveBeenCalledTimes(1)
  })

  test.each([undefined, {}, {Message: 'x'}])(
    'fails without a yes from Postmark: %j',
    async (answer) => {
      mockSend.mockResolvedValue(answer)
      await expect(email()).rejects.toThrow('Postmark')
      expect(mockSend).toHaveBeenCalledTimes(4)
    },
  )
})
