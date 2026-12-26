import type Stripe from 'stripe'
import {z} from 'zod'
import {loadCurrentUser} from '@/lib/users'
import {isWorkshopOrder, workshopNameOf} from '@/lib/workshop-invoice'
import {logEvent} from '@/utils/structured-log'
import {stripe} from '@/utils/stripe'

export type WorkshopTransaction = {
  id: string
  amount: number
  created_at: string
  product_name: string
}

const ViewerSchema = z.object({
  email: z.string().min(1),
  is_verified: z.boolean(),
})

const failed = (reason: unknown, status?: unknown) => {
  logEvent('error', 'workshop_transactions_failed', {reason, status})
  return null
}

/** The address of whoever is signed in, once they have confirmed it. */
async function confirmedEmail(token: string) {
  let user: unknown
  try {
    user = await loadCurrentUser(token)
  } catch (error) {
    const status = (error as {response?: {status?: number}} | null)?.response
      ?.status
    // The sign-in is no good any more. That's no fault of ours.
    if (status === 401 || status === 403) return null
    return failed('user_unavailable', status)
  }
  const viewer = ViewerSchema.safeParse(user)
  if (!viewer.success) return failed('user_unreadable')
  return viewer.data.is_verified ? viewer.data.email : null
}

/** Payment links don't make a Stripe customer, so orders are found by email. */
async function ordersOf(email: string) {
  const orders: Stripe.Checkout.Session[] = []
  let page: Stripe.ApiList<Stripe.Checkout.Session> | undefined
  do {
    page = await stripe.checkout.sessions.list({
      customer_details: {email},
      limit: 100,
      expand: ['data.line_items', 'data.payment_intent'],
      ...(page && {starting_after: page.data[page.data.length - 1].id}),
    })
    orders.push(...page.data)
  } while (page.has_more)
  return orders
}

/** The workshops that whoever is signed in has bought, newest first. */
export async function workshopTransactionsForViewer(
  token: string | undefined,
): Promise<WorkshopTransaction[]> {
  const email = token && (await confirmedEmail(token))
  if (!email) return []

  try {
    return (await ordersOf(email))
      .filter(
        (order) => isWorkshopOrder(order) && order.payment_status === 'paid',
      )
      .flatMap((order) => {
        const payment = order.payment_intent as Stripe.PaymentIntent | null
        const charge = payment?.charges.data[0]
        if (!charge) return []
        return {
          id: charge.id,
          amount: charge.amount,
          created_at: new Date(charge.created * 1000).toISOString(),
          product_name: workshopNameOf(order, charge),
        }
      })
      .sort((a, b) => b.created_at.localeCompare(a.created_at))
  } catch (error) {
    // Not its message, which can have the address in it.
    const {type, name, statusCode} = (error ?? {}) as Record<string, unknown>
    failed(type ?? name, statusCode)
    return []
  }
}
