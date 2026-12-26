import {Stripe} from 'stripe'
import {stripe} from '@/utils/stripe'
import {isRunningPlan} from '@/utils/running-plan'
import {logEvent} from '@/utils/structured-log'

// Stripe's default page cancels at the end of the period. For a past-due plan that
// leaves the failed invoice open, and Stripe goes on charging the card for it. So a
// past-due plan gets two profiles of its own:
//
//   STRIPE_PORTAL_MANAGE_PAST_DUE_ID  pay or change the card, without cancel
//   STRIPE_PORTAL_CANCEL_NOW_ID       cancel only, at once
//
// Until both are set, everyone gets the default page.

type Plan = Pick<
  Stripe.Subscription,
  'id' | 'status' | 'cancel_at' | 'cancel_at_period_end'
>

/** How a member with a past-due plan cancels it: with our own button, or through
 * Support when they have several plans. Null: on Stripe's page, like anyone else. */
export type PastDueCancel = 'here' | 'support' | null

function profiles() {
  const manage = process.env.STRIPE_PORTAL_MANAGE_PAST_DUE_ID ?? ''
  const cancelNow = process.env.STRIPE_PORTAL_CANCEL_NOW_ID ?? ''
  const isProfile = (id: string) => /^bpc_[A-Za-z0-9]+$/.test(id)
  return isProfile(manage) && isProfile(cancelNow) ? {manage, cancelNow} : null
}

const isSetToEnd = (plan: Plan) =>
  plan.cancel_at_period_end || Boolean(plan.cancel_at)

const paymentFailed = (plan: Plan) =>
  plan.status === 'past_due' && !isSetToEnd(plan)

export function pastDueCancel(plans: Plan[]): PastDueCancel {
  if (!profiles() || !plans.some(paymentFailed)) return null
  return plans.filter(isRunningPlan).length === 1 ? 'here' : 'support'
}

function errorField(error: unknown, name: 'type' | 'code') {
  const value =
    typeof error === 'object' && error !== null
      ? Reflect.get(error, name)
      : undefined
  return typeof value === 'string' ? value : 'none'
}

const returnUrl = () =>
  `${process.env.NEXT_PUBLIC_DEPLOYMENT_URL}/user/membership`

const openPage = (customer: string, configuration?: string) =>
  stripe.billingPortal.sessions.create({
    customer,
    return_url: returnUrl(),
    ...(configuration ? {configuration} : {}),
  })

/** Stripe's page for this customer: without its Cancel while a payment failed. */
export async function openBillingPage(customer: string, plans: Plan[]) {
  const configuration = pastDueCancel(plans) ? profiles()?.manage : undefined
  if (!configuration) return openPage(customer)
  try {
    return await openPage(customer, configuration)
  } catch (error) {
    // Paying matters most, so they still get Stripe's default page. Only Stripe's
    // fixed `type` and `code` are logged: its message can quote a customer.
    logEvent('error', 'billing.past_due_page.fell_back', {
      type: errorField(error, 'type'),
      code: errorField(error, 'code'),
    })
    return openPage(customer)
  }
}

/** Stripe's cancel page for the one plan they have, from a fresh read of it. It ends
 * the plan at once, so it only opens while the payment is still missing. Anyone else
 * gets the billing page: paid in the meantime, they can cancel for later there. */
export async function openCancelPage(customer: string, plans: Plan[]) {
  const configuration = profiles()?.cancelNow
  const plan = plans.find(paymentFailed)
  if (!configuration || !plan || pastDueCancel(plans) !== 'here')
    return openBillingPage(customer, plans)

  // Newer than this version of Stripe's types.
  const session = {
    customer,
    configuration,
    return_url: returnUrl(),
    flow_data: {
      type: 'subscription_cancel',
      subscription_cancel: {subscription: plan.id},
      after_completion: {
        type: 'redirect',
        redirect: {return_url: returnUrl()},
      },
    },
  }
  return stripe.billingPortal.sessions.create(session)
}
