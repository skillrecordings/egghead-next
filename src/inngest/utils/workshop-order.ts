import Stripe from 'stripe'
import {SPECIFIC_PRODUCT_PURCHASE_EVENT} from '@/inngest/events/specific-product-purchase'
import {isLifetimePurchase} from '@/inngest/utils/lifetime-helpers'
import {getCustomerDetails, getCustomerId} from '@/inngest/utils/stripe-helpers'
import {retrieveCheckoutSession} from '@/inngest/utils/stripe-webhook-utils'
import {getFeatureFlag} from '@/lib/feature-flags'
import {logEvent} from '@/utils/structured-log'

/**
 * Feature flag keys for every workshop sold via Stripe Payment Links.
 * To add another workshop, just add its feature flag key here.
 */
const WORKSHOP_FLAG_KEYS = [
  'featureFlagCursorWorkshopSale',
  'featureFlagClaudeCodeWorkshopSale',
  'featureFlagCodexWorkshopSale',
  'featureFlagSoftwareFactoryWorkshopSale',
]

// How long to wait before each new look for the workshop. The settings may be a
// little late, or somebody puts them right once they're told.
const WAITS = ['2m', '5m', '15m', '30m', '1h', '2h', '4h', '8h', '8h']
const LOOKS_BEFORE_ALERT = 3

type Reason =
  | 'no_match'
  | 'settings_unreadable'
  | 'no_charge'
  | 'unpaid'
  | 'job_failed'
  | 'email_failed'

/**
 * Somebody may have paid for a workshop and gets no email. Whoever is told
 * looks the order up at Stripe, so this never says who it was.
 */
export function alertWorkshopPurchase(
  reason: Reason,
  order: {
    productId?: string
    amountTotal?: number | null
    stripeEventId?: string
  },
) {
  logEvent('error', 'workshop_purchase_unmatched', {
    reason,
    product_id: order.productId,
    amount_total: order.amountTotal,
    stripe_event_id: order.stripeEventId,
  })
}

/** Everything we sell once is a workshop, but for lifetime memberships. */
const isWorkshopOrder = (order: Stripe.Checkout.Session) =>
  order.mode === 'payment' && !isLifetimePurchase(order)

const chargeOf = ({payment_intent: payment}: Stripe.Checkout.Session) =>
  payment && typeof payment === 'object' ? payment.charges.data[0] : undefined

const linesOf = (order: Stripe.Checkout.Session) =>
  (order.line_items?.data ?? []).flatMap(({price, description}) => {
    const product = price?.product
    if (!price || !product) return []
    const known = typeof product === 'object' ? product : {id: product}
    return {
      productId: known.id,
      productName: ('name' in known && known.name) || description || '',
      priceId: price.id,
    }
  })

type Line = ReturnType<typeof linesOf>[number]

/** Throws when the settings don't answer, so that Inngest asks again. */
async function findWorkshop(
  lines: Line[],
): Promise<{line: Line} | {reason: Reason}> {
  const settings = await Promise.all(
    WORKSHOP_FLAG_KEYS.map((key) => getFeatureFlag(key, 'workshop')),
  )
  const productIds = settings
    .filter(Boolean)
    .map((setting) => (setting as {productId?: unknown}).productId)

  const line = lines.find(({productId}) => productIds.includes(productId))
  if (line) return {line}
  return productIds.every((id) => typeof id === 'string')
    ? {reason: 'no_match'}
    : {reason: 'settings_unreadable'}
}

/**
 * Sends the email for a workshop order. An order that matches no workshop in
 * our settings is looked at again for a day, and somebody is told.
 */
export async function processWorkshopOrder(
  order: Stripe.Checkout.Session,
  stripeEventId: string,
  step: any,
) {
  if (!isWorkshopOrder(order)) return

  const lines = linesOf(order)
  const alert = (reason: Reason) =>
    step.run('tell somebody', () =>
      alertWorkshopPurchase(reason, {
        productId: lines[0]?.productId,
        amountTotal: order.amount_total,
        stripeEventId,
      }),
    )

  if (order.payment_status === 'unpaid') return alert('unpaid')
  const charge = chargeOf(order)
  // Nothing was paid. The email links to an invoice, and there is none.
  if (!charge) return alert('no_charge')
  if (charge.refunded) return

  for (let look = 1; ; look++) {
    const found = await step
      .run(`find the workshop, look ${look}`, () => findWorkshop(lines))
      .catch(() => ({reason: 'settings_unreadable'}))

    if (found.line) {
      if (look > 1 && (await isRefunded(order.id, step))) return
      if (look > LOOKS_BEFORE_ALERT) {
        await step.run('say that it was found after all', () =>
          logEvent('info', 'workshop_purchase_matched_late', {
            product_id: found.line.productId,
            stripe_event_id: stripeEventId,
          }),
        )
      }
      return sendPurchase(order, charge.id, found.line, stripeEventId, step)
    }

    if (look === LOOKS_BEFORE_ALERT) await alert(found.reason)
    const wait = WAITS[look - 1]
    if (!wait) return
    await step.sleep(`wait for look ${look + 1}`, wait)
  }
}

const isRefunded = (checkoutSessionId: string, step: any) =>
  step.run('see if it was refunded meanwhile', async () =>
    Boolean(
      chargeOf(await retrieveCheckoutSession(checkoutSessionId))?.refunded,
    ),
  )

async function sendPurchase(
  order: Stripe.Checkout.Session,
  chargeId: string,
  line: Line,
  stripeEventId: string,
  step: any,
) {
  await step.sendEvent('trigger specific product purchase event', {
    // Inngest drops a second one with the same id, for 24 hours.
    id: `workshop-purchase-${order.id}`,
    name: SPECIFIC_PRODUCT_PURCHASE_EVENT,
    data: {
      provider: 'stripe' as const,
      checkoutSessionId: order.id,
      ...line,
      customerId: getCustomerId(order.customer, order),
      stripeChargeIdentifier: chargeId,
      ...getCustomerDetails(order.customer, order),
      stripeEventId,
      amountTotal: order.amount_total,
    },
  })
}
