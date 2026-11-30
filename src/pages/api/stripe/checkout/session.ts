import {NextApiRequest, NextApiResponse} from 'next'
import {TRPCError} from '@trpc/server'
import {withPagesApiLogging} from '@/lib/logging'
import {stripe} from '@/utils/stripe'
import {
  checkoutSessionIdSchema,
  checkoutCustomerId,
  stripeRequest,
} from '@/server/stripe-input'

const StripeCheckoutSession = async (
  req: NextApiRequest,
  res: NextApiResponse,
) => {
  if (req.method === 'GET') {
    const input = checkoutSessionIdSchema.safeParse(req.query.session_id)
    if (!input.success) {
      res.status(400).end()
      return
    }

    try {
      const session = await stripeRequest(() =>
        stripe.checkout.sessions.retrieve(input.data, {expand: ['customer']}),
      )
      if (!session) {
        res.status(404).end()
        return
      }
      checkoutCustomerId(session.customer)
      const customer = session.customer
      if (!customer || typeof customer === 'string') {
        throw new TRPCError({code: 'BAD_REQUEST'})
      }
      if (customer.deleted) {
        res.status(404).end()
        return
      }

      res.status(200).json({
        email: customer.email,
        amount: (session.amount_total ?? 0) / 100,
        status: session.payment_status,
      })
    } catch (error) {
      // The API logging wrapper records the status once. Never log the Stripe
      // error object: it may contain customer data and request parameters.
      const status =
        error instanceof TRPCError && error.code === 'NOT_FOUND'
          ? 404
          : error instanceof TRPCError && error.code === 'BAD_REQUEST'
          ? 400
          : 500
      res.status(status).end()
    }
  } else {
    res.statusCode = 404
    res.end()
  }
}

export default withPagesApiLogging(StripeCheckoutSession)
