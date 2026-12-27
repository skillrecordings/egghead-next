/** @jest-environment jsdom */
import * as React from 'react'
import {fireEvent, render, screen, waitFor, act} from '@testing-library/react'
import {useViewer} from '@/context/viewer-context'
import {redirectToSubscriptionCheckout} from '@/api/stripe/stripe-checkout-redirect'
import {loadPricingData} from '@/lib/prices'
import {individualPlan, initialPlan} from '@/lib/individual-checkout'
import PricingWidget from '@/components/pricing/pricing-widget'
import cookie from '@/utils/cookies'

const mockPush = jest.fn()
jest.mock('next/navigation', () => ({
  useRouter: () => ({push: mockPush}),
  useSearchParams: () => new URLSearchParams(globalThis.location.search),
}))
jest.mock('@/context/viewer-context', () => ({useViewer: jest.fn()}))
jest.mock('@/lib/prices', () => ({loadPricingData: jest.fn()}))
jest.mock('@/utils/analytics', () => ({track: jest.fn()}))
jest.mock('@/utils/cookies', () => ({
  __esModule: true,
  default: {get: jest.fn()},
}))
jest.mock('@/utils/structured-log', () => ({logEvent: jest.fn()}))
jest.mock('@/api/stripe/stripe-checkout-redirect', () => ({
  redirectToSubscriptionCheckout: jest.fn(),
}))
jest.mock('@/components/pricing/powered-by-stripe', () => () => null)
jest.mock('@/components/pricing/parity-coupon-message', () => () => null)
jest.mock('@/components/pricing/countdown', () => () => null)
jest.mock('@/components/spinner', () => () => null)

const plans = [
  {
    interval: 'year',
    interval_count: 1,
    name: 'Yearly',
    price: 150,
    stripe_price_id: 'original-year',
  },
  {
    interval: 'month',
    interval_count: 3,
    name: 'Quarterly',
    price: 70,
    stripe_price_id: 'original-quarter',
  },
  {
    interval: 'month',
    interval_count: 1,
    name: 'Monthly',
    price: 25,
    stripe_price_id: 'original-month',
  },
]
const cases = [
  {plan: 'annual', label: 'year', id: 'original-year'},
  {plan: 'quarterly', label: 'quarter', id: 'original-quarter'},
  {plan: 'monthly', label: 'month', id: 'original-month'},
] as const
const redirect = jest.mocked(redirectToSubscriptionCheckout)
const location = window.location
const originalFetch = global.fetch
const originalTimeout = AbortSignal.timeout
const env = process.env
const request = jest.fn()
const assign = jest.fn()
const viewer = {
  id: 3,
  email: 'viewer@example.invalid',
  is_pro: false,
  is_instructor: false,
}
const web = 'https://egghead-web.vercel.app'
function visit(search = '', host = 'egghead.io') {
  Object.defineProperty(window, 'location', {
    configurable: true,
    value: {
      protocol: 'https:',
      origin: 'https://' + host,
      host,
      search,
      pathname: '/pricing',
      assign,
    },
  })
}
function identity(signedIn = true, loading = false) {
  // SAFETY: only the fields read by the widget are needed.
  jest.mocked(useViewer).mockReturnValue({
    viewer: signedIn ? viewer : null,
    authToken: signedIn ? 'test-authorization' : undefined,
    loading,
  } as ReturnType<typeof useViewer>)
}
const reply = (route: string) => ({ok: true, json: async () => ({route})})
const buy = () => screen.getByRole('button', {name: 'Become a Member'})
async function pricing(props: React.ComponentProps<typeof PricingWidget> = {}) {
  render(<PricingWidget {...props} />)
  await screen.findByRole('radio', {name: 'month'})
}
beforeEach(() => {
  jest.resetAllMocks()
  process.env = {...env, NEXT_PUBLIC_EGGHEAD_INDIVIDUAL_CHECKOUT: '1'}
  visit()
  global.fetch = request
  AbortSignal.timeout = () => new AbortController().signal
  request.mockResolvedValue(reply('individual'))
  identity()
  redirect.mockResolvedValue(undefined)
  jest
    .mocked(loadPricingData)
    .mockImplementation(async ({quantity = 1} = {quantity: 1}) => ({
      plans,
      quantity,
      mode: quantity === 1 ? 'individual' : 'team',
      available_coupons: {},
      coupon_code_errors: [],
      // SAFETY: the pricing API returns null when no coupon is applied.
      applied_coupon: null as unknown as Awaited<
        ReturnType<typeof loadPricingData>
      >['applied_coupon'],
    }))
})
afterEach(() => {
  process.env = env
  global.fetch = originalFetch
  AbortSignal.timeout = originalTimeout
  Object.defineProperty(window, 'location', {
    configurable: true,
    value: location,
  })
})

it.each(cases)(
  'the primary button hands off only the selected $plan plan',
  async ({label, plan}) => {
    await pricing()
    fireEvent.click(screen.getByRole('radio', {name: label}))
    fireEvent.click(buy())
    await waitFor(() =>
      expect(assign).toHaveBeenCalledWith(
        web + '/pricing?checkout=individual&plan=' + plan,
      ),
    )
    expect(request).toHaveBeenCalledTimes(1)
    expect(request.mock.calls[0][0]).toBe('/api/users/membership-checkout')
    expect(JSON.parse(request.mock.calls[0][1].body)).toEqual({
      viewerId: 3,
      plan,
    })
    expect(redirect).not.toHaveBeenCalled()
    expect(mockPush).not.toHaveBeenCalled()
  },
)
it.each(cases)(
  'classic $plan fallback selects the matching original price without looping',
  async ({plan, id, label}) => {
    visit('?checkout=classic&plan=' + plan)
    request.mockResolvedValue(reply('classic'))
    await pricing({classicPlan: plan})
    expect(
      screen.getByRole('radio', {name: label}).getAttribute('aria-checked'),
    ).toBe('true')
    fireEvent.click(buy())
    await waitFor(() =>
      expect(redirect).toHaveBeenCalledWith({
        email: viewer.email,
        authToken: 'test-authorization',
        priceId: id,
        quantity: 1,
        coupon: undefined,
      }),
    )
    expect(JSON.parse(request.mock.calls[0][1].body).plan).toBeNull()
    expect(assign).not.toHaveBeenCalled()
  },
)
it('makes sign-in primary for a signed-out buyer without probing their email', async () => {
  identity(false)
  await pricing()
  expect(screen.getByRole('button', {name: /Create an account/})).toBeTruthy()
  fireEvent.click(buy())
  await waitFor(() =>
    expect(assign).toHaveBeenCalledWith(
      web + '/pricing?checkout=individual&plan=annual',
    ),
  )
  expect(JSON.parse(request.mock.calls[0][1].body)).toEqual({
    viewerId: null,
    plan: 'annual',
  })
  expect(mockPush).not.toHaveBeenCalled()
})
it('the new account button preserves the selected quote on the existing email form', async () => {
  identity(false)
  request.mockResolvedValue(reply('classic'))
  await pricing()
  fireEvent.click(screen.getByRole('radio', {name: 'quarter'}))
  fireEvent.click(screen.getByRole('button', {name: /Create an account/}))
  await waitFor(() =>
    expect(mockPush).toHaveBeenCalledWith(
      '/pricing/email?priceId=original-quarter&quantity=1',
    ),
  )
  expect(redirect).not.toHaveBeenCalled()
  expect(assign).not.toHaveBeenCalled()
})
it.each([
  'off',
  'preview',
  'paused',
  'restart',
  'referral',
  'coupon',
  'cancelled',
])('keeps the original path for %s', async (mode) => {
  if (mode === 'off') delete process.env.NEXT_PUBLIC_EGGHEAD_INDIVIDUAL_CHECKOUT
  if (mode === 'preview') visit('', 'example.vercel.app')
  if (mode === 'paused')
    process.env.NEXT_PUBLIC_EGGHEAD_INDIVIDUAL_CHECKOUT = 'paused'
  if (mode === 'referral')
    jest
      .mocked(cookie.get)
      .mockImplementation((key) => (key === 'rc' ? 'ref' : null))
  if (mode === 'coupon') visit('?coupon=test')
  if (mode === 'cancelled') visit('?stripe=cancelled')
  request.mockResolvedValue(reply('classic'))
  await pricing({restart: mode === 'restart'})
  fireEvent.click(buy())
  await waitFor(() => expect(redirect).toHaveBeenCalledTimes(1))
  if (mode === 'off' || mode === 'preview')
    expect(request).not.toHaveBeenCalled()
  else expect(JSON.parse(request.mock.calls[0][1].body).plan).toBeNull()
  expect(assign).not.toHaveBeenCalled()
  expect(
    screen
      .getByRole('link', {name: /manage your membership/})
      .getAttribute('href'),
  ).toBe(web + '/profile')
})
it('a team still pays for all seats on the original path', async () => {
  await pricing()
  fireEvent.change(screen.getByRole('spinbutton'), {target: {value: '3'}})
  request.mockResolvedValue(reply('classic'))
  await waitFor(() =>
    expect(
      screen
        .getByRole('button', {name: 'Level Up My Team'})
        .hasAttribute('disabled'),
    ).toBe(false),
  )
  fireEvent.click(screen.getByRole('button', {name: 'Level Up My Team'}))
  await waitFor(() =>
    expect(redirect).toHaveBeenCalledWith(
      expect.objectContaining({quantity: 3}),
    ),
  )
  expect(JSON.parse(request.mock.calls[0][1].body).plan).toBeNull()
})
it('paid buyers go straight to their new membership even in classic mode', async () => {
  visit('?checkout=classic')
  request.mockResolvedValue(reply('profile'))
  await pricing()
  fireEvent.click(buy())
  await waitFor(() => expect(assign).toHaveBeenCalledWith(web + '/profile'))
  expect(redirect).not.toHaveBeenCalled()
})
it.each(['pending', 'covered', 'error', 'network', 'unexpected', 'loading'])(
  'never retries a payment on the other system after %s',
  async (result) => {
    if (result === 'loading') identity(true, true)
    if (result === 'network') request.mockRejectedValue(new Error('offline'))
    else
      request.mockResolvedValue(
        result === 'error' ? {ok: false} : reply(result),
      )
    await pricing()
    fireEvent.click(buy())
    await screen.findByRole('alert')
    expect(redirect).not.toHaveBeenCalled()
    expect(mockPush).not.toHaveBeenCalled()
    expect(assign).not.toHaveBeenCalled()
  },
)
it('asks the buyer to wait when the account check is rate limited', async () => {
  request.mockResolvedValue({ok: false, status: 429})
  await pricing()
  fireEvent.click(buy())
  expect((await screen.findByRole('alert')).textContent).toBe(
    'Too many attempts. Wait a moment and try again.',
  )
  expect(request).toHaveBeenCalledTimes(1)
  expect(redirect).not.toHaveBeenCalled()
})
it('ignores a repeat click while an account check is outstanding', async () => {
  let resolve: (response: ReturnType<typeof reply>) => void = () => {}
  request.mockReturnValue(
    new Promise((done) => {
      resolve = done
    }),
  )
  await pricing()
  fireEvent.click(buy())
  expect(screen.getByRole('button').hasAttribute('disabled')).toBe(true)
  fireEvent.click(screen.getByRole('button'))
  await act(async () => {
    resolve(reply('individual'))
  })
  expect(request).toHaveBeenCalledTimes(1)
  expect(assign).toHaveBeenCalledTimes(1)
})
it('rejects changed prices, terms, mismatched IDs, discounts and explicit referral signals', () => {
  const quote = {
    currentPlan: plans[0],
    priceId: plans[0].stripe_price_id,
    quantity: 1,
    hasCoupon: false,
    referral: false,
    params: new URLSearchParams(),
  }
  for (const change of [
    {price: 149},
    {interval_count: 2},
    {interval: 'week'},
    {stripe_price_id: 'stale'},
    {price_discounted: '140'},
  ]) {
    expect(
      individualPlan({...quote, currentPlan: {...plans[0], ...change}}),
    ).toBeNull()
  }
  for (const change of [
    {hasCoupon: true},
    {quantity: 2},
    {referral: true},
    {priceId: undefined},
  ]) {
    expect(individualPlan({...quote, ...change})).toBeNull()
  }
  for (const key of [
    'rc',
    'af',
    'signed_af',
    'coupon',
    'checkout',
    'stripe',
    'session_id',
  ]) {
    expect(
      individualPlan({...quote, params: new URLSearchParams(key + '=value')}),
    ).toBeNull()
  }
  expect(initialPlan(['monthly', 'annual'])).toBe('annualPrice')
})
