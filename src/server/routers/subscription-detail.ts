import {router, baseProcedure} from '../trpc'
import {TRPCError} from '@trpc/server'
import {z} from 'zod'
import {stripeCustomerIdSchema, stripeRequest} from '../stripe-input'
import {stripe} from '../../utils/stripe'
import {Stripe} from 'stripe'
import isEmpty from 'lodash/isEmpty'
import {isRunningPlan} from '@/utils/running-plan'
import {openBillingPage, openCancelPage, pastDueCancel} from '../billing-portal'
import {
  assertOwnsStripeCustomer,
  viewerStripeCustomers,
} from '../stripe-ownership'

export const subscriptionDetailsRouter = router({
  /** The page can be old by the time they press Cancel, so this reads Stripe again. */
  cancelPastDue: baseProcedure
    .input(z.object({stripeCustomerId: stripeCustomerIdSchema}))
    .mutation(async ({input: {stripeCustomerId}, ctx}) => {
      const viewer = await viewerStripeCustomers(ctx?.userToken)
      assertOwnsStripeCustomer(viewer, stripeCustomerId)

      const {url} = await stripeRequest(async () => {
        const {data} = await stripe.subscriptions.list({
          customer: stripeCustomerId,
          limit: 100,
        })
        return openCancelPage(stripeCustomerId, data)
      })
      return {url}
    }),
  forStripeCustomerId: baseProcedure
    .input(
      z.object({
        stripeCustomerId: stripeCustomerIdSchema.optional(),
      }),
    )
    .query(async ({input, ctx}) => {
      const {stripeCustomerId} = input
      if (!stripeCustomerId) throw new TRPCError({code: 'BAD_REQUEST'})

      const viewer = await viewerStripeCustomers(ctx?.userToken)
      assertOwnsStripeCustomer(viewer, stripeCustomerId)

      const subscriptions = await stripeRequest(() =>
        stripe.subscriptions.list({customer: stripeCustomerId, limit: 100}),
      )

      const session = await stripeRequest(() =>
        openBillingPage(stripeCustomerId, subscriptions.data),
      )

      if (!session) throw new Error(`no session loaded for ${stripeCustomerId}`)

      const customer = (await stripeRequest(() =>
        stripe.customers.retrieve(stripeCustomerId, {
          expand: ['default_source', 'subscriptions.data.latest_invoice'],
        }),
      )) as Stripe.Customer

      const balance = customer?.balance

      // Newest first. An unfinished checkout never hides the plan they have.
      const subscription =
        subscriptions.data.find(isRunningPlan) ?? subscriptions.data[0]

      if (subscription) {
        const originalPrice = subscription.items.data[0]?.price
        const latestInvoice =
          typeof subscription.latest_invoice === 'string'
            ? await stripe.invoices.retrieve(subscription.latest_invoice)
            : subscription.latest_invoice
        const billingScheme = originalPrice?.billing_scheme || 'per_unit'

        const product =
          typeof originalPrice?.product === 'string'
            ? await stripe.products.retrieve(originalPrice.product)
            : (originalPrice?.product as Stripe.Product)

        // Try fetching the upcoming invoice
        let upcomingInvoice: Stripe.Invoice | null = null
        if (isEmpty(subscription.canceled_at)) {
          // Only retrieve it if the subscription hasn't been cancelled,
          // otherwise it will result in a StripeInvalidRequestError.
          try {
            upcomingInvoice = await stripe.invoices.retrieveUpcoming({
              customer: stripeCustomerId,
              subscription: subscription.id,
            })
          } catch (error) {
            console.error('Error fetching upcoming invoice:', error)
          }
        }
        // Get the actual subscription recurring amount from upcoming invoice line items
        let recurringSubscriptionAmount: number | null = null
        if (upcomingInvoice?.lines?.data) {
          // Filter for subscription line items only (exclude one-time charges)
          const subscriptionLineItems = upcomingInvoice.lines.data.filter(
            (line) =>
              line.type === 'subscription' &&
              line.subscription === subscription.id,
          )
          if (subscriptionLineItems.length > 0) {
            recurringSubscriptionAmount = subscriptionLineItems.reduce(
              (total, item) => total + (item.amount || 0),
              0,
            )
          }
        }
        // Priority: Use recurring amount from upcoming invoice lines, then original
        const accuratePrice = recurringSubscriptionAmount
          ? {...originalPrice, unit_amount: recurringSubscriptionAmount}
          : originalPrice

        return {
          portalUrl: session.url,
          pastDueCancel: pastDueCancel(subscriptions.data),
          billingScheme,
          subscription,
          price: accuratePrice,
          product,
          latestInvoice,
          upcomingInvoice,
          accountBalance: balance,
          recurringSubscriptionAmount,
        }
      } else {
        return {
          portalUrl: session.url,
          customer,
        }
      }
    }),
})
