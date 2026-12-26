/** @jest-environment jsdom */
import * as React from 'react'
import {render, screen} from '@testing-library/react'
import WorkshopTransactions from '@/components/workshop-transactions'
import {workshopTransactionsForViewer} from '@/server/workshop-transactions'
import {logEvent} from '@/utils/structured-log'

const mockUser = jest.fn()
const mockOrders = jest.fn()
let mockShown: unknown
let mockStatus = 'success'
let mockViewer: unknown

jest.mock('@/lib/users', () => ({
  loadCurrentUser: (...args: unknown[]) => mockUser(...args),
}))
jest.mock('@/utils/stripe', () => ({
  stripe: {
    checkout: {sessions: {list: (...args: unknown[]) => mockOrders(...args)}},
  },
}))
jest.mock('@/utils/structured-log', () => ({logEvent: jest.fn()}))
jest.mock('@/context/viewer-context', () => ({
  useViewer: () => ({viewer: mockViewer}),
}))
jest.mock('@/app/_trpc/client', () => ({
  trpc: {
    stripe: {
      workshopTransactionsForCurrent: {
        useQuery: () => ({data: mockShown, status: mockStatus}),
      },
    },
  },
}))

const order = (id: string, more: Record<string, unknown> = {}) => ({
  id: `cs_${id}`,
  mode: 'payment',
  payment_status: 'paid',
  payment_link: 'plink_1',
  extra: 'NOT_SHOWN',
  customer_details: {email: 'ada@example.com'},
  line_items: {data: [{description: `Workshop ${id}`}]},
  payment_intent: {
    charges: {
      data: [
        {
          id: `ch_${id}`,
          amount: 25000,
          created: 1750000000 + Number(id),
          extra: 'NOT_SHOWN',
        },
      ],
    },
  },
  ...more,
})
const page = (data: unknown[], has_more = false) => ({data, has_more})
const logged = () => (logEvent as jest.Mock).mock.calls

beforeEach(() => {
  mockUser.mockReset().mockResolvedValue({
    id: 1,
    email: 'ada@example.com',
    is_verified: true,
  })
  mockOrders.mockReset().mockResolvedValue(page([order('1')]))
  ;(logEvent as jest.Mock).mockReset()
  mockStatus = 'success'
  mockViewer = {is_verified: true}
})

test("lists the signed-in person's workshops, newest first", async () => {
  mockOrders
    .mockResolvedValueOnce(page([order('1'), order('3')], true))
    .mockResolvedValueOnce(page([order('2')]))

  expect(await workshopTransactionsForViewer('token')).toEqual(
    ['3', '2', '1'].map((id) => ({
      id: `ch_${id}`,
      amount: 25000,
      created_at: new Date((1750000000 + Number(id)) * 1000).toISOString(),
      product_name: `Workshop ${id}`,
    })),
  )
  expect(mockUser.mock.calls).toEqual([['token']])
  const asked = {
    customer_details: {email: 'ada@example.com'},
    limit: 100,
    expand: ['data.line_items', 'data.payment_intent'],
  }
  expect(mockOrders.mock.calls).toEqual([
    [asked],
    [{...asked, starting_after: 'cs_3'}],
  ])
  expect(logged()).toEqual([])
})

test.each([
  ['a membership', {mode: 'subscription'}],
  ['an order from another checkout, like lifetime', {payment_link: null}],
  ['one that is not paid', {payment_status: 'unpaid'}],
  ['one without a charge, so without an invoice', {payment_intent: null}],
])('leaves out %s', async (_name, more) => {
  mockOrders.mockResolvedValue(page([order('1', more), order('2')]))
  const found = await workshopTransactionsForViewer('token')
  expect(found.map(({id}) => id)).toEqual(['ch_2'])
})

test('an order without a name for what was bought', async () => {
  mockOrders.mockResolvedValue(page([order('1', {line_items: {data: []}})]))
  const [found] = await workshopTransactionsForViewer('token')
  expect(found.product_name).toBe('egghead Workshop')
})

describe('without a confirmed address', () => {
  afterEach(() => expect(mockOrders).not.toHaveBeenCalled())

  test('signed out', async () => {
    expect(await workshopTransactionsForViewer(undefined)).toEqual([])
    expect(mockUser).not.toHaveBeenCalled()
    expect(logged()).toEqual([])
  })

  test('not confirmed yet', async () => {
    mockUser.mockResolvedValue({
      id: 1,
      email: 'ada@example.com',
      is_verified: false,
    })
    expect(await workshopTransactionsForViewer('token')).toEqual([])
    expect(logged()).toEqual([])
  })

  test.each([
    {id: 1, email: 'ada@example.com'},
    {id: 1, email: 'ada@example.com', is_verified: null},
    {id: 1, email: 'ada@example.com', is_verified: 'true'},
    {id: 1, email: '', is_verified: true},
    {id: 1, is_verified: true},
    '<html>',
    null,
  ])('Rails sends something we cannot read: %j', async (answer) => {
    mockUser.mockResolvedValue(answer)
    expect(await workshopTransactionsForViewer('token')).toEqual([])
    expect(logged()).toEqual([
      ['error', 'workshop_transactions_failed', {reason: 'user_unreadable'}],
    ])
  })

  test.each([401, 403])('Rails refuses the sign-in: %s', async (status) => {
    mockUser.mockRejectedValue({response: {status}})
    expect(await workshopTransactionsForViewer('token')).toEqual([])
    expect(logged()).toEqual([])
  })

  test.each([{response: {status: 502}}, new Error('about ada@example.com')])(
    'Rails does not answer: %j',
    async (error: any) => {
      mockUser.mockRejectedValue(error)
      expect(await workshopTransactionsForViewer('token')).toEqual([])
      expect(logged()).toEqual([
        [
          'error',
          'workshop_transactions_failed',
          {reason: 'user_unavailable', status: error.response?.status},
        ],
      ])
    },
  )
})

test("Stripe doesn't answer", async () => {
  mockOrders.mockRejectedValue(
    Object.assign(new Error('about ada@example.com'), {
      type: 'StripeAPIError',
      statusCode: 500,
    }),
  )
  expect(await workshopTransactionsForViewer('token')).toEqual([])
  expect(logged()).toEqual([
    [
      'error',
      'workshop_transactions_failed',
      {reason: 'StripeAPIError', status: 500},
    ],
  ])
})

test('every workshop links to its invoice', async () => {
  mockOrders.mockResolvedValue(page([order('1'), order('2')]))
  mockShown = await workshopTransactionsForViewer('token')
  expect(JSON.stringify(mockShown)).not.toContain('NOT_SHOWN')
  render(<WorkshopTransactions />)
  expect(
    screen
      .getAllByRole('link', {name: 'view invoice'})
      .map((link) => link.getAttribute('href')),
  ).toEqual(['/workshop/invoice/ch_2', '/workshop/invoice/ch_1'])
  expect(document.body.textContent).toContain('Workshop 1')
  expect(document.body.textContent).toContain('$250.00')
})

describe('nothing to list', () => {
  beforeEach(() => (mockShown = []))

  test('says how to see them, when the address is not confirmed', () => {
    mockViewer = {is_verified: false}
    render(<WorkshopTransactions headingAs="h3" />)
    expect(document.body.textContent).toBe(
      'Bought a workshop? Sign in with an email link to see it here.',
    )
    expect(
      screen
        .getByRole('link', {name: 'Sign in with an email link'})
        .getAttribute('href'),
    ).toBe('/login')
  })

  test.each([{is_verified: true}, {}, {is_verified: null}, null, undefined])(
    'says nothing to anybody else: %j',
    (viewer) => {
      mockViewer = viewer
      const {container} = render(<WorkshopTransactions />)
      expect(container.innerHTML).toBe('')
    },
  )

  test('waits for the answer', () => {
    mockViewer = {is_verified: false}
    mockStatus = 'loading'
    mockShown = undefined
    const {container} = render(<WorkshopTransactions />)
    expect(container.innerHTML).toBe('')
  })
})
