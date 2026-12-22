import {pgQuery} from '@/db'
import {stripeAdapter} from '@/adapters/stripe-adapter'
import {logEvent} from '@/utils/structured-log'

export type LastCharge = {
  hasSubscription: boolean
  amountPaid: number
}

/**
 * Who Rails says a token belongs to, or null if it won't vouch for it.
 */
async function getUserIdForToken(authToken: string): Promise<number | null> {
  try {
    const response = await fetch(
      `${process.env.NEXT_PUBLIC_AUTH_DOMAIN}/api/v1/users/current?minimal=true`,
      {headers: {Authorization: `Bearer ${authToken}`}},
    )
    if (!response.ok) return null

    const id = (await response.json())?.id
    return Number.isSafeInteger(id) && id > 0 ? id : null
  } catch {
    return null
  }
}

/**
 * What the signed-in person last paid for their active subscription.
 *
 * The only thing that says who they are is their token, checked by Rails. Don't
 * take an email or id from the caller: the `eh_user` cookie isn't signed, so
 * anyone can put anyone's details in it.
 *
 * What this returns goes into the page, so it's only what the page shows. The
 * page works without it, so a failed lookup is logged and answered with null.
 */
export async function getLastChargeForActiveSubscription(
  authToken?: string,
): Promise<LastCharge | null> {
  const userId = authToken ? await getUserIdForToken(authToken) : null
  if (!userId) return null

  let stage: 'db' | 'stripe' = 'db'
  try {
    const subscriptionId = await activeSubscriptionId(userId)
    if (!subscriptionId) return null

    stage = 'stripe'
    const subscription = await stripeAdapter.getSubscription(subscriptionId)
    return {
      hasSubscription: true,
      amountPaid:
        Number(subscription?.latest_invoice?.charge?.amount ?? 0) / 100,
    }
  } catch (error: any) {
    // The message can hold Stripe ids or SQL values. Stripe's `type` and both
    // libraries' `code` are fixed words, like 42703 or resource_missing.
    logEvent('error', 'subscription.last_charge_failed', {
      stage,
      error_type: fixedWord(error?.type) ?? fixedWord(error?.name),
      error_code: fixedWord(error?.code),
    })
    return null
  }
}

const fixedWord = (value: unknown) =>
  typeof value === 'string' && /^[A-Za-z0-9_]{1,64}$/.test(value)
    ? value
    : undefined

async function activeSubscriptionId(
  userId: number,
): Promise<string | undefined> {
  const {rows} = await pgQuery(
    `
    select account_subscriptions.stripe_subscription_id as stripe_subscription_id
    from account_users
    join account_subscriptions on account_subscriptions.account_id = account_users.account_id
    where account_users.user_id = $1
    and account_subscriptions.status = 'active'
    and account_subscriptions.stripe_subscription_id not like '%sub_gift_not_in_stripe%'
    order by account_subscriptions.created_at desc, account_subscriptions.id desc
    limit 1`,
    [userId],
  )
  return rows[0]?.stripe_subscription_id
}
