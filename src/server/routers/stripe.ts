import {router, baseProcedure} from '../trpc'
import {TRPCError} from '@trpc/server'
import {
  checkoutSessionIdSchema,
  checkoutCustomerId,
  recentCheckout,
  stripeRequest,
} from '../stripe-input'
import {z} from 'zod'
import {stripe} from '../../utils/stripe'
import {Stripe} from 'stripe'
import {findStripeCustomerIdByEmail} from '../../utils/stripe-customer'
import {
  assertOwnsStripeCustomer,
  stripeIdOf,
  viewerStripeCustomers,
} from '../stripe-ownership'
import {workshopTransactionsForViewer} from '../workshop-transactions'

export const stripeRouter = router({
  checkoutSessionById: baseProcedure
    .input(
      z.object({
        checkoutSessionId: checkoutSessionIdSchema,
      }),
    )
    .query(async ({input, ctx}) => {
      const session = recentCheckout(
        await stripeRequest(() =>
          stripe.checkout.sessions.retrieve(input.checkoutSessionId),
        ),
      )

      const customer = await stripeRequest(() =>
        stripe.customers.retrieve(checkoutCustomerId(session.customer)),
      )

      // The session id is the buyer's post-checkout capability (it sits in
      // the success URL), so return only what the confirm pages render.
      return {
        customer: publicCustomer(customer),
        session: publicSession(session),
      }
    }),
  postCheckoutDetails: baseProcedure
    .input(
      z.object({
        checkoutSessionId: checkoutSessionIdSchema,
      }),
    )
    .query(async ({input, ctx}) => {
      const session = recentCheckout(
        await stripeRequest(() =>
          stripe.checkout.sessions.retrieve(input.checkoutSessionId, {
            expand: ['payment_intent', 'invoice'],
          }),
        ),
      )

      const customer = (await stripe.customers.retrieve(
        session.customer as string,
      )) as Stripe.Customer

      if (session.mode === 'payment') {
        // this is a one-time payment, we expect a Payment Intent
        const paymentIntent = session.payment_intent as Stripe.PaymentIntent

        if (!paymentIntent)
          throw new Error('no payment intent found for one-time purchase')

        const chargeId = paymentIntent.charges.data[0].id

        const charge = await stripe.charges.retrieve(chargeId)

        if (!charge) throw new Error('no charge loaded for this checkout')

        return {
          customer: publicCustomer(customer),
          session: publicSession(session),
          charge: publicCharge(charge),
        }
      }

      if (session.mode === 'subscription') {
        // this is a subscription, we expect an Invoice
        if (!('invoice' in session))
          throw new Error('no invoice found for subscription')

        const invoice = session.invoice as Stripe.Invoice

        const chargeId = invoice.charge as string

        const charge = await stripe.charges.retrieve(chargeId)

        if (!charge) throw new Error('no charge loaded for this checkout')

        return {
          customer: publicCustomer(customer),
          session: publicSession(session),
          charge: publicCharge(charge),
        }
      }

      return {
        customer: publicCustomer(customer),
        session: publicSession(session),
        charge: null,
      }
    }),
  getSubscription: baseProcedure
    .input(
      z.object({
        subscriptionId: z.string().optional(),
      }),
    )
    .query(async ({input, ctx}) => {
      if (!input.subscriptionId) return null
      const viewer = await viewerStripeCustomers(ctx?.userToken)
      const subscription = await stripe.subscriptions.retrieve(
        input.subscriptionId,
      )
      assertOwnsStripeCustomer(viewer, stripeIdOf(subscription.customer))
      // The workshop pages only read the billing interval.
      return {
        id: subscription.id,
        status: subscription.status,
        items: {
          data: subscription.items.data.map((item) => ({
            plan: {
              interval: item.plan?.interval,
              interval_count: item.plan?.interval_count,
            },
          })),
        },
      }
    }),
  workshopTransactionsForCurrent: baseProcedure.query(({ctx}) =>
    workshopTransactionsForViewer(ctx?.userToken),
  ),
})

function publicCustomer(customer: Stripe.Customer | Stripe.DeletedCustomer) {
  return {
    id: customer.id,
    email: 'email' in customer ? customer.email : null,
  }
}

function publicSession(session: Stripe.Checkout.Session) {
  return {
    id: session.id,
    mode: session.mode,
    payment_status: session.payment_status,
    amount_total: session.amount_total,
    amount_subtotal: session.amount_subtotal,
    currency: session.currency,
  }
}

function publicCharge(charge: Stripe.Charge) {
  return {
    id: charge.id,
    balance_transaction: stripeIdOf(charge.balance_transaction),
  }
}
