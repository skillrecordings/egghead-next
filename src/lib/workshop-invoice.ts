import type {GetServerSideProps} from 'next'
import type Stripe from 'stripe'
import {stripe} from '@/utils/stripe'
import {logEvent} from '@/utils/structured-log'

/** What the invoice shows. Nothing else goes to the browser. */
export type WorkshopInvoiceDetails = {
  id: string
  productName: string
  created: number
  amount: number
  currency: string
  status: 'Paid' | 'Refunded' | 'Pending'
  customerName: string | null
  customerEmail: string | null
  receiptUrl: string | null
}

// Some payments, by bank for example, have a py_ id.
const CHARGE_ID = /^(ch|py)_[A-Za-z0-9]+$/

async function findCharge(id: string) {
  try {
    return await stripe.charges.retrieve(id)
  } catch (error) {
    if ((error as {code?: string} | null)?.code === 'resource_missing')
      return null
    throw error
  }
}

/**
 * Workshops are sold through payment links, and no other one-time order ever
 * was. A payment link for something else that is sold once needs a check of its
 * own here, on the product or on the link's metadata.
 */
export const isWorkshopOrder = (order: Stripe.Checkout.Session) =>
  order.mode === 'payment' && Boolean(order.payment_link)

export const workshopNameOf = (
  order: Stripe.Checkout.Session,
  charge: Stripe.Charge,
) =>
  order.line_items?.data[0]?.description ||
  charge.description ||
  'egghead Workshop'

async function findWorkshopOrder({payment_intent: payment}: Stripe.Charge) {
  if (!payment) return undefined
  const {data} = await stripe.checkout.sessions.list({
    payment_intent: typeof payment === 'string' ? payment : payment.id,
    limit: 1,
    expand: ['data.line_items'],
  })
  return data.find(isWorkshopOrder)
}

export async function loadWorkshopInvoice(
  chargeId: unknown,
): Promise<WorkshopInvoiceDetails | null> {
  if (typeof chargeId !== 'string' || !CHARGE_ID.test(chargeId)) return null

  const charge = await findCharge(chargeId)
  const order = charge && (await findWorkshopOrder(charge))
  if (!order) return null

  return {
    id: charge.id,
    productName: workshopNameOf(order, charge),
    created: charge.created,
    amount: charge.amount,
    currency: charge.currency,
    status:
      charge.status !== 'succeeded'
        ? 'Pending'
        : charge.refunded
        ? 'Refunded'
        : 'Paid',
    customerName: charge.billing_details.name ?? null,
    customerEmail: charge.billing_details.email ?? null,
    receiptUrl: charge.receipt_url ?? null,
  }
}

/** For every page that shows a workshop's invoice. Null if Stripe didn't answer. */
export const workshopInvoiceProps: GetServerSideProps<{
  invoice: WorkshopInvoiceDetails | null
}> = async ({params, res}) => {
  res.setHeader('Cache-Control', 'private, no-store')
  try {
    const invoice = await loadWorkshopInvoice(params?.merchantChargeId)
    return invoice ? {props: {invoice}} : {notFound: true}
  } catch (error) {
    // Not its message, which can have the id in it.
    const {type, name, statusCode} = (error ?? {}) as Record<string, unknown>
    logEvent('error', 'workshop_invoice_failed', {
      reason: type ?? name,
      status: statusCode,
    })
    res.statusCode = 503
    return {props: {invoice: null}}
  }
}
