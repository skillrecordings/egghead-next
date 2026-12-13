import type {PricingPlan} from '@/types'

export const membershipSite = 'https://egghead-web.vercel.app'
export type Plan = 'monthly' | 'quarterly' | 'annual'
export type CheckoutRoute =
  | 'individual'
  | 'classic'
  | 'profile'
  | 'covered'
  | 'pending'

export function isPlan(value: unknown): value is Plan {
  return value === 'monthly' || value === 'quarterly' || value === 'annual'
}

export function initialPlan(plan: unknown) {
  if (plan === 'monthly') return 'monthlyPrice'
  if (plan === 'quarterly') return 'quarterlyPrice'
  return 'annualPrice'
}

// Never translate another price, a discounted quote or a seat bundle into a
// full-price subscription. The new site quotes and validates its own price.
export function individualPlan({
  currentPlan,
  priceId,
  quantity,
  hasCoupon,
  referral,
  params,
}: {
  currentPlan: PricingPlan
  priceId?: string
  quantity: number
  hasCoupon: boolean
  referral: boolean
  params: Pick<URLSearchParams, 'has'>
}): Plan | null {
  if (
    quantity !== 1 ||
    !priceId ||
    currentPlan.stripe_price_id !== priceId ||
    currentPlan.price_discounted != null ||
    referral ||
    hasCoupon ||
    [
      'coupon',
      'checkout',
      'stripe',
      'session_id',
      'rc',
      'af',
      'signed_af',
    ].some((key) => params.has(key))
  )
    return null
  const {price, interval, interval_count} = currentPlan
  if (interval === 'year' && interval_count === 1 && price === 150)
    return 'annual'
  if (interval === 'month' && interval_count === 3 && price === 70)
    return 'quarterly'
  if (interval === 'month' && interval_count === 1 && price === 25)
    return 'monthly'
  return null
}

export function individualPricing(plan: Plan) {
  return membershipSite + '/pricing?checkout=individual&plan=' + plan
}

// "paused" stops new handoffs but keeps the paid and pending checks for
// people returning from the new site. Unset leaves the old checkout alone.
export function checkoutMode() {
  const mode = process.env.NEXT_PUBLIC_EGGHEAD_INDIVIDUAL_CHECKOUT
  return mode === '1' || mode === 'paused' ? mode : 'off'
}

export function checkoutHost(host: string) {
  return host === 'egghead.io' || host === 'www.egghead.io'
}
