import {inngest} from '@/inngest/inngest.server'
import {STRIPE_WEBHOOK_EVENT} from '@/inngest/events/stripe-webhook'
import {
  validateEnvironment,
  retrieveCheckoutSession,
  processLifetimePurchase,
} from '@/inngest/utils/stripe-webhook-utils'
import {
  alertWorkshopPurchase,
  processWorkshopOrder,
} from '@/inngest/utils/workshop-order'

/**
 * Processes a checkout session and handles different purchase types
 */
export const stripeWebhookCheckoutSessionCompleted = inngest.createFunction(
  {
    id: `stripe-webhook-checkout.session.completed`,
    name: 'Stripe Webhook checkout.session.completed',
    onFailure: async ({event}) => {
      const stripeEvent = event.data.event.data.event
      const order = stripeEvent.data.object
      // There's nothing to do here for a membership.
      if (order.mode === 'subscription') return
      alertWorkshopPurchase('job_failed', {
        amountTotal: order.amount_total,
        stripeEventId: stripeEvent.id,
      })
    },
  },
  {
    event: STRIPE_WEBHOOK_EVENT,
    if: 'event.data.event.type == "checkout.session.completed"',
  },
  async ({event, step}) => {
    // Step 0: Validate environment configuration
    validateEnvironment()

    // Extract checkout session data
    const checkoutSessionEvent = event.data.event
    const checkoutSessionId = checkoutSessionEvent.data.object.id

    // Step 1: Retrieve the checkout session with all necessary details
    const checkoutSession = await step.run(
      'retrieve checkout session',
      async () => retrieveCheckoutSession(checkoutSessionId),
    )

    // Step 2: Process workshop orders (if applicable)
    await processWorkshopOrder(checkoutSession, checkoutSessionEvent.id, step)

    // Step 3: Process lifetime purchases (if applicable)
    await processLifetimePurchase(checkoutSession, checkoutSessionEvent, step)

    // Return the event data
    return event.data.event.data
  },
)
