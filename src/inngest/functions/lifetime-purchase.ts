import {inngest} from '@/inngest/inngest.server'
import {LIFETIME_PURCHASE_EVENT} from '@/inngest/events/lifetime-purchase'
import {alertLifetimePurchase} from '@/inngest/utils/lifetime-helpers'
import {assertEmailTaken} from '@/inngest/utils/email-taken'
import {isDoneBefore, rememberDone} from '@/inngest/utils/order-done'
import {stripe} from '@/utils/stripe'
import {logEvent} from '@/utils/structured-log'
import {NonRetriableError} from 'inngest'
import axios from 'axios'
import {z} from 'zod'
import {sendAnEmail} from '@/utils/send-an-email'
import {LifetimePromoEmail} from '@/emails/lifetime-promo-email'

const LIFETIME_PRICE_ID = 'price_1P1Dip2nImeJXwdJCCqfTViv'

// Stripe refuses to cancel one that is over.
const PLAN_IS_OVER = ['canceled', 'incomplete_expired']

const railsToken = process.env.EGGHEAD_SUPPORT_BOT_TOKEN || ''
const EGGHEAD_AUTH_DOMAIN = process.env.NEXT_PUBLIC_AUTH_DOMAIN || ''

const eggAxios = axios.create({
  baseURL: EGGHEAD_AUTH_DOMAIN,
  headers: {
    Authorization: `Bearer ${railsToken}`,
  },
})

/** Null for one that Stripe doesn't have: Rails makes up ids for gifts. */
const findPlan = (id: string) =>
  stripe.subscriptions.retrieve(id).catch((error) => {
    if (error?.code === 'resource_missing') return null
    throw error
  })

export const lifetimePurchase = inngest.createFunction(
  {
    id: `commerce-lifetime-purchase`,
    name: 'Commerce: Lifetime Purchase',
    onFailure: async ({event}) =>
      alertLifetimePurchase('job_failed', event.data.event.data),
  },
  {
    event: LIFETIME_PURCHASE_EVENT,
  },
  async ({event, step}) => {
    if (await isDoneBefore('lifetime', event, step))
      return {success: true, doneBefore: true}

    // Look up the user
    const customer = await step.run('get stripe customer', async () => {
      const customer = await stripe.customers.retrieve(event.data.customerId)

      if (!customer) {
        throw new Error('Customer not found')
      }

      if ('deleted' in customer) {
        throw new NonRetriableError('Customer is deleted')
      }

      return customer
    })

    const email = customer.email

    // Find or create the user with Lifetime Subscription
    const {active_subscription_stripe_ids} = await step.run(
      'create user with lifetime subscription',
      async () => {
        // is this endpoint idempotent? Because inngest will run it multiple times.
        const response = await eggAxios.post('/api/v1/lifetime_subscriptions', {
          email,
          site: 'egghead.io',
          stripe_charge_id: event.data.stripeChargeIdentifier,
          stripe_customer_id: event.data.customerId,
        })

        const ResponseSchema = z.object({
          user: z.object({
            id: z.number(),
            email: z.string(),
          }),
          active_subscription_stripe_ids: z.array(z.string()),
          is_new_user: z.boolean(),
        })

        return ResponseSchema.parse(response.data)
      },
    )

    // Only the plans from before this order. An order can come again, when a
    // newer plan is one that somebody wants.
    const hasNewerPlan = await step.run(
      'cancel active subscriptions',
      async () => {
        let hasNewerPlan = false
        for (const id of active_subscription_stripe_ids) {
          const plan = await findPlan(id)
          if (!plan || PLAN_IS_OVER.includes(plan.status)) continue
          if (plan.created < event.data.orderedAt) {
            await stripe.subscriptions.cancel(id, {prorate: true})
          } else {
            hasNewerPlan = true
          }
        }
        return hasNewerPlan
      },
    )
    if (hasNewerPlan) {
      await step.run('tell somebody about the newer plan', () =>
        logEvent('warn', 'lifetime_purchase_newer_plan', {
          stripe_event_id: event.data.stripeEventId,
        }),
      )
    }

    // Send promo email with bonus workshop recordings
    await step.run('send promo email', async () => {
      if (!customer.email) {
        throw new NonRetriableError('Customer email not found')
      }

      const answer = await sendAnEmail({
        Component: LifetimePromoEmail,
        componentProps: {
          customerName: customer.name || undefined,
          cursorWorkshopUrl: process.env.LIFETIME_PROMO_CURSOR_WORKSHOP_URL!,
          claudeCodeWorkshopUrl:
            process.env.LIFETIME_PROMO_CLAUDE_CODE_WORKSHOP_URL!,
        },
        Subject: 'egghead for life bonus workshop recordings',
        To: customer.email,
        ReplyTo: 'support@egghead.io',
        type: 'transactional',
      })
      assertEmailTaken(answer)
    })

    await rememberDone('lifetime', event, step)
    return {success: true}
  },
)
