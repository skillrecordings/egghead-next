/** @jest-environment jsdom */
import * as React from 'react'
import {cleanup, fireEvent, render, screen} from '@testing-library/react'
import * as anyWorkshop from '@/pages/workshop/invoice/[merchantChargeId]'
import * as claudeCode from '@/pages/workshop/claude-code/invoice/[merchantChargeId]'
import * as cursor from '@/pages/workshop/cursor/invoice/[merchantChargeId]'

const mockCharge = jest.fn()
const mockOrders = jest.fn()
const mockReload = jest.fn()

jest.mock('next/router', () => ({
  useRouter: () => ({reload: () => mockReload()}),
}))
jest.mock('stripe', () => ({
  __esModule: true,
  default: class {
    charges = {retrieve: (...args: unknown[]) => mockCharge(...args)}
    checkout = {
      sessions: {list: (...args: unknown[]) => mockOrders(...args)},
    }
  },
}))

const EXTRA = 'NOT_ON_THE_INVOICE'
const charge = {
  id: 'ch_1',
  object: 'charge',
  amount: 25000,
  amount_refunded: 0,
  created: 1750000000,
  currency: 'usd',
  status: 'succeeded',
  refunded: false,
  description: null,
  payment_intent: 'pi_1',
  receipt_url: 'https://pay.stripe.com/receipts/1',
  billing_details: {
    name: 'Ada Buyer',
    email: 'ada@example.com',
  },
  customer: {extra: EXTRA},
  extra: EXTRA,
}
const order = {
  id: 'cs_1',
  mode: 'payment',
  payment_link: 'plink_1',
  extra: EXTRA,
  line_items: {
    data: [
      {
        description: 'A Live Workshop',
        price: {id: 'price_1', product: 'prod_1'},
      },
    ],
  },
}
const pages = [
  {path: 'invoice', page: anyWorkshop},
  {path: 'claude-code/invoice', page: claudeCode},
  {path: 'cursor/invoice', page: cursor},
]

const setHeader = jest.fn()
let res: {statusCode: number}
const open = (page: (typeof pages)[number]['page'], id = 'ch_1') =>
  page.getServerSideProps({
    params: {merchantChargeId: id},
    req: {headers: {}},
    res,
    resolvedUrl: `/workshop/invoice/${id}`,
  } as any) as Promise<any>

let logged: string
beforeEach(() => {
  logged = ''
  for (const level of ['log', 'warn', 'error'] as const)
    jest
      .spyOn(console, level)
      .mockImplementation((...args) => void (logged += args.join(' ')))
  setHeader.mockReset()
  mockReload.mockReset()
  res = {statusCode: 200, setHeader, getHeader: () => undefined} as any
  mockCharge.mockReset().mockResolvedValue(charge)
  mockOrders.mockReset().mockResolvedValue({data: [order]})
})
afterEach(() => {
  cleanup()
  jest.restoreAllMocks()
})

describe.each(pages)('/workshop/$path', ({page}) => {
  test('gets what the invoice shows, and only that', async () => {
    const {props} = await open(page)
    expect(props).toEqual({
      invoice: {
        id: 'ch_1',
        productName: 'A Live Workshop',
        created: 1750000000,
        amount: 25000,
        currency: 'usd',
        status: 'Paid',
        customerName: 'Ada Buyer',
        customerEmail: 'ada@example.com',
        receiptUrl: 'https://pay.stripe.com/receipts/1',
      },
    })
    expect(JSON.stringify(props)).not.toContain(EXTRA)
  })

  test('shows it', async () => {
    const Page = page.default as any
    render(<Page {...(await open(page)).props} />)
    expect(screen.getByRole('heading', {level: 1}).textContent).toBe(
      'Your Invoice for A Live Workshop',
    )
    const text = document.body.textContent ?? ''
    for (const shown of [
      'Invoice ID: ch_1',
      'Status: Paid',
      'Ada Buyer',
      'ada@example.com',
      'USD $250.00',
    ])
      expect(text).toContain(shown)
    expect(
      screen.getByRole('link', {name: /stripe receipt/i}).getAttribute('href'),
    ).toBe('https://pay.stripe.com/receipts/1')
    expect(
      decodeURIComponent(
        screen.getByRole('link', {name: /email/i}).getAttribute('href') ?? '',
      ),
    ).toContain('/workshop/invoice/ch_1')
    // Not through our own image server, which beta.egghead.io doesn't have.
    expect(screen.getByAltText('egghead.io').getAttribute('src')).toMatch(
      /^https:\/\/res\.cloudinary\.com\//,
    )
  })

  test("isn't stored anywhere", async () => {
    await open(page)
    expect(setHeader).toHaveBeenCalledWith('Cache-Control', 'private, no-store')
  })

  test.each([
    ['a membership', () => mockOrders.mockResolvedValue({data: []})],
    [
      'a membership with a checkout',
      () =>
        mockOrders.mockResolvedValue({
          data: [{...order, mode: 'subscription'}],
        }),
    ],
    [
      'an order from another checkout, like lifetime',
      () =>
        mockOrders.mockResolvedValue({data: [{...order, payment_link: null}]}),
    ],
    [
      'a charge without a payment to look the order up by',
      () => mockCharge.mockResolvedValue({...charge, payment_intent: null}),
    ],
    [
      'an id that does not exist',
      () =>
        mockCharge.mockRejectedValue(
          Object.assign(new Error("No such charge: 'ch_1'"), {
            code: 'resource_missing',
          }),
        ),
    ],
  ])('says the same for %s: not found', async (_name, given) => {
    given()
    expect(await open(page)).toEqual({notFound: true})
    expect(setHeader).toHaveBeenCalledWith('Cache-Control', 'private, no-store')
    expect(logged).not.toContain('ch_1')
  })

  test.each(['txn_1', 'cs_live_1', '../customers/cus_1', 'ch_', 'ch_1?x=1'])(
    "doesn't ask Stripe about %s",
    async (id) => {
      expect(await open(page, id)).toEqual({notFound: true})
      expect(mockCharge).not.toHaveBeenCalled()
    },
  )

  test.each([mockCharge, mockOrders])(
    "asks people to try again when Stripe doesn't answer",
    async (call) => {
      call.mockRejectedValue(
        Object.assign(new Error('No answer about ch_1'), {type: 'StripeAPI'}),
      )
      const {props} = await open(page)
      expect(props).toEqual({invoice: null})
      expect(res.statusCode).toBe(503)
      expect(logged).toContain('workshop_invoice_failed')
      expect(logged).toContain('StripeAPI')
      expect(logged).not.toContain('ch_1')

      const Page = page.default as any
      render(<Page {...props} />)
      expect(screen.getByRole('heading').textContent).toBe(
        "We couldn't load your invoice.",
      )
      expect(document.body.textContent).toContain('Please try again')
      fireEvent.click(screen.getByRole('button', {name: 'Try again'}))
      expect(mockReload).toHaveBeenCalledTimes(1)
    },
  )
})

test('asks Stripe for no more than it needs', async () => {
  await open(anyWorkshop)
  expect(mockCharge.mock.calls).toEqual([['ch_1']])
  expect(mockOrders.mock.calls).toEqual([
    [{payment_intent: 'pi_1', limit: 1, expand: ['data.line_items']}],
  ])
})

test('logs a reason for a failure that is not from Stripe', async () => {
  mockOrders.mockResolvedValue(undefined)
  expect((await open(anyWorkshop)).props).toEqual({invoice: null})
  expect(logged).toContain('TypeError')
})

test('a payment that Stripe sends in full', async () => {
  mockCharge.mockResolvedValue({...charge, payment_intent: {id: 'pi_1'}})
  await open(anyWorkshop)
  expect(mockOrders.mock.calls[0][0].payment_intent).toBe('pi_1')
})

test.each([
  [{refunded: true}, 'Refunded'],
  [{refunded: false, amount_refunded: 100}, 'Paid'],
  [{status: 'pending'}, 'Pending'],
])('%j is %s', async (change, status) => {
  mockCharge.mockResolvedValue({...charge, ...change})
  expect((await open(anyWorkshop)).props.invoice.status).toBe(status)
})

test('an order without a name for what was bought', async () => {
  mockOrders.mockResolvedValue({
    data: [{...order, line_items: {data: [{price: {id: 'price_1'}}]}}],
  })
  expect((await open(anyWorkshop)).props.invoice.productName).toBe(
    'egghead Workshop',
  )
  mockCharge.mockResolvedValue({...charge, description: 'From the charge'})
  expect((await open(anyWorkshop)).props.invoice.productName).toBe(
    'From the charge',
  )
})

test('a buyer without a name or a receipt', async () => {
  mockCharge.mockResolvedValue({
    ...charge,
    receipt_url: null,
    billing_details: {name: null, email: 'ada@example.com'},
  })
  const {props} = await open(anyWorkshop)
  // Next can't send undefined.
  expect(props).toStrictEqual(JSON.parse(JSON.stringify(props)))
  const Page = anyWorkshop.default as any
  render(<Page {...props} />)
  expect(screen.queryByText(/stripe receipt/i)).toBeNull()
})
