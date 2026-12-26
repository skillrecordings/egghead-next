/** @jest-environment jsdom */
import React from 'react'
import {act, fireEvent, render, screen} from '@testing-library/react'
import toast from 'react-hot-toast'
import Membership from '@/app/user/membership/page'
import BillingSection from '@/components/team/billing-section'

const mockUser = {id: 42, is_pro: true, roles: [] as string[]}
let mockAccounts: unknown[] = []
let mockBilling: unknown
let mockBillingStatus = 'success'
const mockCancel = jest.fn()
let mockCancelling = false
let mockHandlers: {onSuccess(data: {url: string}): void; onError(): void}

jest.mock('@/context/viewer-context', () => ({
  useViewer: () => ({viewer: mockUser}),
}))
jest.mock('@/utils/analytics', () => ({track: jest.fn()}))
jest.mock('react-hot-toast', () => ({
  __esModule: true,
  default: {error: jest.fn()},
}))
jest.mock('@/components/pricing/pricing-widget', () => () => <p>Pricing</p>)
jest.mock('@/app/_trpc/client', () => ({
  trpc: {
    user: {
      accountsForCurrent: {
        useQuery: () => ({status: 'success', data: mockAccounts}),
      },
    },
    subscriptionDetails: {
      forStripeCustomerId: {
        useQuery: () => ({status: mockBillingStatus, data: mockBilling}),
      },
      cancelPastDue: {
        useMutation: (handlers: typeof mockHandlers) => {
          mockHandlers = handlers
          return {mutate: mockCancel, isLoading: mockCancelling}
        },
      },
    },
  },
}))

const portalUrl = 'https://billing.stripe.com/test-fixture'
const failed = /Your last payment didn’t go through/
const ending = 'Your membership is set to end'
const button = 'Update Your Subscription or Payment Method'

function account(status: string, more: Record<string, unknown> = {}) {
  return {
    owner: {id: 42, email: 'owner@example.invalid'},
    members: [{id: 42}],
    capacity: 1,
    stripe_customer_id: 'cus_fixture',
    slug: 'fixture',
    subscriptions: [
      {status, type: 'paid', current_period_end: '2027-01-01T12:00:00Z'},
    ],
    ...more,
  }
}

function billing(status: string, more: Record<string, unknown> = {}) {
  return {
    portalUrl,
    product: {name: 'Annual membership'},
    price: {
      billing_scheme: 'per_unit',
      unit_amount: 25000,
      currency: 'usd',
      recurring: {interval: 'year', interval_count: 1},
    },
    upcomingInvoice: {next_payment_attempt: 1798804800, amount_due: 25000},
    subscription: {
      status,
      canceled_at: null,
      cancel_at_period_end: false,
      current_period_start: 1767268800,
      current_period_end: 1798804800,
      items: {data: [{quantity: 3}]},
      plan: {amount: 25000},
      ...more,
    },
  }
}

beforeEach(() => {
  jest.spyOn(console, 'debug').mockImplementation(() => {})
  jest.clearAllMocks()
  mockAccounts = []
  mockBilling = undefined
  mockBillingStatus = 'success'
  mockCancelling = false
})
afterEach(() => jest.restoreAllMocks())

const billingLink = () => screen.getByRole('link', {name: button})
const keepIt =
  /To keep your membership, pay what’s still open\. ?The button below opens our billing page\. Open the plan there\. If you see Confirm payment, choose that\. If not, choose Update payment method\./
const freePage = /This account has free access here/

it('shows a member whose payment failed what happened and where to pay', () => {
  mockAccounts = [account('past_due')]
  mockBilling = billing('past_due')
  render(<Membership />)
  expect(screen.getByText(failed)).toBeInTheDocument()
  expect(document.body).toHaveTextContent(keepIt)
  expect(screen.queryByText(ending)).not.toBeInTheDocument()
  expect(billingLink()).toHaveAttribute('href', portalUrl)
  expect(screen.queryByText(freePage)).not.toBeInTheDocument()
  expect(screen.queryByText('Pricing')).not.toBeInTheDocument()
  expect(screen.queryByText(/automatically renew/)).not.toBeInTheDocument()
  expect(screen.queryByRole('link', {name: /team members/})).toBeNull()
})

it('shows a team owner whose payment failed the same, with the way to the team', () => {
  mockAccounts = [account('past_due', {capacity: 3})]
  mockBilling = billing('past_due')
  render(<Membership />)
  expect(screen.getByText(failed)).toBeInTheDocument()
  expect(document.body).toHaveTextContent(keepIt)
  expect(screen.queryByText(ending)).not.toBeInTheDocument()
  expect(billingLink()).toHaveAttribute('href', portalUrl)
  expect(screen.queryByText(/automatically renew/)).not.toBeInTheDocument()
  expect(screen.getByRole('link', {name: /team members/})).toHaveAttribute(
    'href',
    '/team',
  )
})

it.each(['active', 'trialing', 'past_due'])(
  'keeps a member of a team whose plan is %s on the team page, without billing',
  (status) => {
    mockAccounts = [
      account(status, {
        capacity: 3,
        owner: {id: 7, email: 'owner@example.invalid'},
        members: [{id: 7}, {id: 42}],
      }),
    ]
    render(<Membership />)
    expect(
      screen.getByText('You are a member of a team account.'),
    ).toBeInTheDocument()
    expect(screen.queryByText(failed)).not.toBeInTheDocument()
    expect(screen.queryByRole('link', {name: button})).toBeNull()
  },
)

describe('somebody with an ended plan of their own', () => {
  const own = {capacity: 0, owner: {id: 42, email: 'me@example.invalid'}}
  const theirs = {
    capacity: 3,
    owner: {id: 7, email: 'owner@example.invalid'},
    members: [{id: 7}, {id: 42}],
  }

  it('is on the team that pays for them now, whichever comes first', () => {
    const accounts = [account('canceled', own), account('active', theirs)]
    mockAccounts = accounts
    const view = render(<Membership />)
    const says = () => {
      expect(
        screen.getByText('You are a member of a team account.'),
      ).toBeInTheDocument()
      expect(
        screen.getByRole('link', {name: 'owner@example.invalid'}),
      ).toBeInTheDocument()
      expect(screen.queryByText(freePage)).not.toBeInTheDocument()
    }
    says()
    mockAccounts = [...accounts].reverse()
    view.rerender(<Membership />)
    says()
  })

  it('still sees the team when nobody owns it', () => {
    mockAccounts = [
      account('canceled', own),
      account('active', {...theirs, owner: null}),
    ]
    render(<Membership />)
    expect(
      screen.getByText('You are a member of a team account.'),
    ).toBeInTheDocument()
    expect(document.body).not.toHaveTextContent(/managed by|manager|undefined/)
    expect(
      screen.getByRole('link', {name: 'support@egghead.io'}),
    ).toBeInTheDocument()
  })

  it('keeps the free page when that team ended too', () => {
    mockAccounts = [account('canceled', own), account('canceled', theirs)]
    render(<Membership />)
    expect(screen.getByText(freePage)).toBeInTheDocument()
  })

  it('sees their own billing while their own plan runs', () => {
    mockAccounts = [
      account('active', theirs),
      account('active', {...own, capacity: 1}),
    ]
    mockBilling = billing('active')
    render(<Membership />)
    expect(billingLink()).toHaveAttribute('href', portalUrl)
  })
})

it('does not call somebody a member of a team whose plan ended', () => {
  mockAccounts = [
    account('canceled', {
      capacity: 3,
      owner: {id: 7, email: 'owner@example.invalid'},
      members: [{id: 7}, {id: 42}],
    }),
  ]
  render(<Membership />)
  expect(screen.getByText(freePage)).toBeInTheDocument()
})

it.each(['active', 'trialing'])(
  'says nothing about a payment for a plan that is %s',
  (status) => {
    mockAccounts = [account(status)]
    mockBilling = billing(status)
    render(<Membership />)
    expect(screen.queryByText(failed)).not.toBeInTheDocument()
    expect(screen.getByText(/automatically renew/)).toBeInTheDocument()
    expect(billingLink()).toHaveAttribute('href', portalUrl)
  },
)

// Rails can be a moment behind Stripe. Stripe says whether a payment failed.
it('goes by Stripe when the payment has since gone through', () => {
  mockAccounts = [account('past_due')]
  mockBilling = billing('active')
  render(<Membership />)
  expect(screen.queryByText(failed)).not.toBeInTheDocument()
  expect(screen.getByText(/automatically renew/)).toBeInTheDocument()
})

// Its period is the one they haven't paid for, so no date tells how long they have.
it.each([
  [1, {cancel_at_period_end: true}],
  [3, {cancel_at_period_end: true}],
  [1, {cancel_at: 1798804800}],
])(
  'promises no access to somebody past due who cancelled (%i seats, %j)',
  (capacity, more) => {
    mockAccounts = [account('past_due', {capacity})]
    mockBilling = billing('past_due', more)
    render(<Membership />)
    expect(screen.getByText(ending)).toBeInTheDocument()
    expect(screen.getByText(/may still try your card/)).toBeInTheDocument()
    expect(
      screen.getByRole('link', {name: 'support@egghead.io'}),
    ).toHaveAttribute('href', 'mailto:support@egghead.io')
    expect(billingLink()).toHaveAttribute('href', portalUrl)
    expect(document.body).not.toHaveTextContent(/2027|full access|keep your/)
  },
)

it.each([
  [1, 'cancelled'],
  [3, 'cancel'],
])(
  'still gives the last day of a paid plan that ends (%i seats)',
  (capacity, says) => {
    mockAccounts = [account('active', {capacity})]
    mockBilling = billing('active', {cancel_at_period_end: true})
    render(<Membership />)
    expect(screen.getByText(says)).toBeInTheDocument()
    expect(screen.getByText('January 1st, 2027')).toBeInTheDocument()
    expect(screen.queryByText(ending)).not.toBeInTheDocument()
  },
)

describe('when Stripe has no running plan and Rails still has one', () => {
  const ended = 'Your membership has ended'
  const stillPro = /still have access to a Pro Membership/

  it.each([
    [1, 'nothing', {portalUrl}, 0],
    [3, 'nothing', {portalUrl}, 0],
    [1, 'an unfinished plan', billing('incomplete'), 0],
    [1, 'an unpaid plan', billing('unpaid'), 1],
    [3, 'an unpaid plan', billing('unpaid'), 1],
  ])(
    'says a past-due plan has ended (%i seats, Stripe has %s)',
    (capacity, _has, data, waysToPay) => {
      mockAccounts = [account('past_due', {capacity})]
      mockBilling = data
      render(<Membership />)
      expect(screen.getByText(ended)).toBeInTheDocument()
      expect(screen.getByText(/can take a minute/)).toBeInTheDocument()
      expect(screen.queryByText(stillPro)).not.toBeInTheDocument()
      expect(document.body).not.toHaveTextContent(
        /undefined|automatically renew/,
      )
      const links = screen.queryAllByRole('link', {name: button})
      expect(links.map((link) => link.getAttribute('href'))).toEqual(
        Array(waysToPay).fill(portalUrl),
      )
    },
  )

  const team = {
    capacity: 3,
    owner: {id: 7, email: 'owner@example.invalid'},
    members: [{id: 7}, {id: 42}],
  }
  it.each([
    ['somebody else’s team', 'active', team],
    ['somebody else’s team', 'past_due', team],
    ['a second account of their own', 'active', {slug: 'second'}],
    ['a second account of their own', 'past_due', {slug: 'second'}],
  ])('keeps the text for somebody with %s that is %s', (_, status, more) => {
    mockAccounts = [account('past_due'), account(status, more)]
    mockBilling = {portalUrl}
    render(<Membership />)
    expect(screen.queryByText(ended)).not.toBeInTheDocument()
    expect(screen.getByText(stillPro)).toBeInTheDocument()
  })

  it('goes by nothing else once the other account ended too', () => {
    mockAccounts = [account('past_due'), account('canceled', team)]
    mockBilling = {portalUrl}
    render(<Membership />)
    expect(screen.getByText(ended)).toBeInTheDocument()
  })

  // It may never have been Stripe's, so Stripe can't say that it ended.
  it.each([1, 3])('keeps the text for any other plan (%i seats)', (seats) => {
    mockAccounts = [account('active', {capacity: seats})]
    mockBilling = {portalUrl}
    render(<Membership />)
    expect(screen.queryByText(ended)).not.toBeInTheDocument()
    expect(screen.getByText(stillPro)).toBeInTheDocument()
    expect(billingLink()).toHaveAttribute('href', portalUrl)
  })

  it('keeps it too when Rails has another running plan beside it', () => {
    const own = account('past_due')
    mockAccounts = [
      {
        ...own,
        subscriptions: [
          ...own.subscriptions,
          ...account('active').subscriptions,
        ],
      },
    ]
    mockBilling = {portalUrl}
    render(<Membership />)
    expect(screen.queryByText(ended)).not.toBeInTheDocument()
    expect(screen.getByText(stillPro)).toBeInTheDocument()
  })

  it.each(['loading', 'error'])('says nothing while the read is %s', (read) => {
    mockAccounts = [account('past_due')]
    mockBillingStatus = read
    render(<Membership />)
    expect(screen.queryByText(ended)).not.toBeInTheDocument()
  })
})

it.each([1, 3])('takes the renewal date from Stripe (%i seats)', (capacity) => {
  const [plan] = account('trialing').subscriptions
  mockAccounts = [
    account('trialing', {
      capacity,
      subscriptions: [{...plan, current_period_end: null}],
    }),
  ]
  mockBilling = billing('trialing')
  render(<Membership />)
  expect(document.body).toHaveTextContent(
    /renew for \$250 on January 1st, 2027/,
  )
})

it.each(['canceled', 'unpaid', 'incomplete', 'incomplete_expired'])(
  'leaves the page of somebody whose plan is %s as it was',
  (status) => {
    mockAccounts = [account(status)]
    render(<Membership />)
    expect(screen.getByText(freePage)).toBeInTheDocument()
    expect(screen.queryByRole('link', {name: button})).toBeNull()
  },
)

it('goes by the running plan when an ended one comes first', () => {
  const gift = {
    status: 'canceled',
    type: 'gift',
    current_period_end: '2030-01-01T12:00:00Z',
  }
  const paid = account('past_due')
  mockAccounts = [{...paid, subscriptions: [gift, ...paid.subscriptions]}]
  mockBilling = billing('past_due')
  render(<Membership />)
  expect(screen.queryByText(/pre-paid/)).not.toBeInTheDocument()
  expect(screen.getByText(failed)).toBeInTheDocument()
})

it('still shows a running gift as a gift', () => {
  mockAccounts = [
    account('active', {
      subscriptions: [
        {
          status: 'active',
          type: 'gift',
          current_period_end: '2999-01-01T12:00:00Z',
        },
      ],
    }),
  ]
  render(<Membership />)
  expect(screen.getByText(/pre-paid egghead membership/)).toBeInTheDocument()
})

describe('canceling a past-due plan', () => {
  const pastDue = (
    pastDueCancel: 'here' | 'support' | null,
    status = 'past_due',
  ) => ({
    ...billing(status),
    pastDueCancel,
  })
  const cancel = () => screen.queryByRole('button', {name: 'Cancel Membership'})

  it.each([
    [1, 'Canceling ends this membership right away.'],
    [3, 'Canceling ends the team membership right away, for everyone on it.'],
  ])(
    'with %i seats, says what it does and asks our server',
    (capacity, says) => {
      mockAccounts = [account('past_due', {capacity})]
      mockBilling = pastDue('here')
      const view = render(<Membership />)
      expect(screen.getByText(says)).toBeInTheDocument()
      expect(billingLink()).toHaveAttribute('href', portalUrl)
      fireEvent.click(cancel()!)
      expect(mockCancel).toHaveBeenCalledWith({stripeCustomerId: 'cus_fixture'})

      mockCancelling = true
      view.rerender(<Membership />)
      expect(
        screen.getByRole('button', {name: 'Opening Stripe…'}),
      ).toBeDisabled()
    },
  )

  it('goes to the page our server opened', () => {
    mockAccounts = [account('past_due')]
    mockBilling = pastDue('here')
    render(<Membership />)
    act(() => mockHandlers.onSuccess({url: '#the-cancel-page'}))
    expect(window.location.hash).toBe('#the-cancel-page')
  })

  it('says so when Stripe’s page can’t be opened', () => {
    mockAccounts = [account('past_due')]
    mockBilling = pastDue('here')
    render(<Membership />)
    act(() => mockHandlers.onError())
    expect(toast.error).toHaveBeenCalledWith(
      expect.stringContaining('support@egghead.io'),
      expect.anything(),
    )
  })

  it.each(['past_due', 'active'])(
    'sends somebody with several plans to Support, also when the newest is %s',
    (status) => {
      mockAccounts = [account('active')]
      mockBilling = pastDue('support', status)
      render(<Membership />)
      expect(screen.getByText(/more than one plan/)).toBeInTheDocument()
      expect(document.body).toHaveTextContent(keepIt)
      expect(
        screen.getByRole('link', {name: 'support@egghead.io'}),
      ).toHaveAttribute('href', 'mailto:support@egghead.io')
      expect(cancel()).toBeNull()
      expect(billingLink()).toHaveAttribute('href', portalUrl)
    },
  )

  it('sends them to Support when the newest of several is set to end', () => {
    const more = {cancel_at_period_end: true, canceled_at: 1767268800}
    mockAccounts = [account('past_due')]
    mockBilling = {...billing('past_due', more), pastDueCancel: 'support'}
    const view = render(<Membership />)
    expect(screen.getByText(/more than one plan/)).toBeInTheDocument()
    expect(screen.queryByText(ending)).not.toBeInTheDocument()
    view.rerender(<BillingSection stripeCustomerId="cus_fixture" />)
    expect(screen.getByRole('alert')).toHaveTextContent(/more than one plan/)
  })

  it('has no button of our own while Stripe’s page still cancels', () => {
    mockAccounts = [account('past_due')]
    mockBilling = pastDue(null)
    render(<Membership />)
    expect(screen.getByText(failed)).toBeInTheDocument()
    expect(cancel()).toBeNull()
  })

  it('is there on the team page too', () => {
    mockBilling = pastDue('here')
    const view = render(<BillingSection stripeCustomerId="cus_fixture" />)
    expect(screen.getByText(/for everyone on it/)).toBeInTheDocument()
    fireEvent.click(cancel()!)
    expect(mockCancel).toHaveBeenCalledWith({stripeCustomerId: 'cus_fixture'})

    mockBilling = pastDue('support', 'active')
    view.rerender(<BillingSection stripeCustomerId="cus_fixture" />)
    expect(screen.getByRole('alert')).toHaveTextContent(/more than one plan/)
    expect(cancel()).toBeNull()
  })
})

describe('team billing', () => {
  const nextDate = () =>
    screen.getByText('Next Billing Date').nextElementSibling?.textContent

  it('does not call a past-due plan canceled, and says how to pay', () => {
    mockBilling = billing('past_due')
    render(<BillingSection stripeCustomerId="cus_fixture" />)
    expect(screen.getByRole('alert')).toHaveTextContent(failed)
    expect(screen.getByRole('alert')).toHaveTextContent(keepIt)
    expect(screen.getByRole('alert')).not.toHaveTextContent(ending)
    expect(nextDate()).toBe('-')
  })

  it('says a past-due plan that is set to end still has a payment open', () => {
    mockBilling = billing('past_due', {canceled_at: 1767268800})
    render(<BillingSection stripeCustomerId="cus_fixture" />)
    expect(screen.getByRole('alert')).toHaveTextContent(ending)
    expect(screen.getByRole('alert')).not.toHaveTextContent(/keep your/)
    expect(nextDate()).toBe('Canceled')
  })

  it.each([
    ['active', null, '2027/01/01'],
    ['trialing', null, '2027/01/01'],
    ['active', 1767268800, 'Canceled'],
    ['canceled', 1767268800, 'Canceled'],
  ])(
    '%s, canceled at %s: next billing date %s',
    (status, canceled_at, date) => {
      mockBilling = billing(status, {canceled_at})
      render(<BillingSection stripeCustomerId="cus_fixture" />)
      expect(screen.queryByRole('alert')).toBeNull()
      expect(nextDate()).toBe(date)
    },
  )
})
