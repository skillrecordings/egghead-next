import {getFeatureFlag} from '@/lib/feature-flags'
import {loadCurrentUser} from '@/lib/users'
import {
  LiveWorkshopSchema,
  type LiveWorkshop,
  type WorkshopForSale,
  type WorkshopOffer,
} from '@/types'
import {logEvent} from '@/utils/structured-log'
import {stripe} from '@/utils/stripe'
import {isEarlyBirdActive} from '@/utils/workshop'
import {stripeIdOf} from './stripe-ownership'

const readSettings = async (flag: string): Promise<LiveWorkshop> =>
  LiveWorkshopSchema.parse(
    (await getFeatureFlag(flag, 'workshop')) || undefined,
  )

const codeFor = (workshop: LiveWorkshop, isMember: boolean) => {
  if (!workshop?.isSaleLive) return null
  const earlyBird = isEarlyBirdActive(workshop)
  const code = isMember
    ? earlyBird
      ? workshop.stripeEarlyBirdMemberCouponCode
      : workshop.stripeMemberCouponCode
    : earlyBird
    ? workshop.stripeEarlyBirdCouponCode
    : null
  return code || null
}

/** The same for everybody. */
export async function workshopForSale(
  flag: string,
): Promise<WorkshopForSale | null> {
  const workshop = await readSettings(flag)
  if (!workshop) return null
  return {
    date: workshop.date,
    startTime: workshop.startTime,
    timeZone: workshop.timeZone,
    utcOffset: workshop.utcOffset,
    endTime: workshop.endTime,
    isSaleLive: workshop.isSaleLive,
    isEuFriendly: workshop.isEuFriendly,
    isEarlyBird: isEarlyBirdActive(workshop),
    workshopPrice: workshop.workshopPrice,
    ...(workshop.isSaleLive && {stripePaymentLink: workshop.stripePaymentLink}),
    stripeEarlyBirdMemberDiscount: workshop.stripeEarlyBirdMemberDiscount,
    stripeMemberDiscount: workshop.stripeMemberDiscount,
    stripeEarlyBirdNonMemberDiscount: workshop.stripeEarlyBirdNonMemberDiscount,
    couponCode: codeFor(workshop, false),
  }
}

/** The price for whoever is signed in. It's the public one if we can't tell. */
export async function workshopOffer(
  flag: string,
  token: string | undefined,
): Promise<WorkshopOffer> {
  const workshop = await readSettings(flag)
  const plan = token && workshop?.isSaleLive ? await planOf(token) : null
  return {
    isYearlyMember: plan === 'yearly',
    isMonthlyOrQuarterly: plan === 'monthly or quarterly',
    couponCode: codeFor(workshop, plan === 'yearly'),
  }
}

const unknownPlan = (reason: unknown, status?: unknown) => {
  logEvent('warn', 'workshop_member_price_unknown', {reason, status})
  return null
}

type Viewer = {
  id?: number
  roles?: string[]
  accounts?: {
    stripe_customer_id?: string
    subscriptions?: {stripe_subscription_id?: string}[]
  }[]
}

async function planOf(token: string) {
  let viewer: Viewer | null
  try {
    viewer = await loadCurrentUser(token)
  } catch (error) {
    const status = (error as {response?: {status?: number}} | null)?.response
      ?.status
    // The sign-in is no good any more. That's no fault of ours.
    if (status === 401 || status === 403) return null
    return unknownPlan('user_unavailable', status)
  }
  if (!viewer?.id) return unknownPlan('user_unreadable')
  if (viewer.roles?.includes('lifetime_subscriber')) return 'yearly'

  const account = viewer.accounts?.[0]
  const subscriptionId = account?.subscriptions?.[0]?.stripe_subscription_id
  if (!subscriptionId) return null

  try {
    const {customer, items} = await stripe.subscriptions.retrieve(
      subscriptionId,
    )
    if (stripeIdOf(customer) !== account.stripe_customer_id) return null
    const plan = items.data[0]?.plan
    if (plan?.interval === 'year') return 'yearly'
    return plan?.interval === 'month' && [1, 3].includes(plan.interval_count)
      ? 'monthly or quarterly'
      : null
  } catch (error) {
    // Not its message, which can have the subscription's id in it.
    const {type, name, statusCode} = (error ?? {}) as Record<string, unknown>
    return unknownPlan(type ?? name, statusCode)
  }
}
