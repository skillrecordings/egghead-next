import axios from '@/utils/configured-axios'
import {getStripe} from '@/utils/load-stripe'
import cookie from '../../utils/cookies'
import toast from 'react-hot-toast'
import {logEvent} from '@/utils/structured-log'
import {CheckoutClosed} from '@/lib/checkout-closed'

// `onStillHere` is for a page that shows it's leaving: Stripe wouldn't open, or
// the buyer came back and the browser shows the page as they left it.
async function goToStripe(sessionId: string, onStillHere?: () => void) {
  const stripe = await getStripe()
  if (!stripe) throw new Error('Stripe not loaded 😭')

  let done = false
  const stillHere = () => {
    done = true
    window.removeEventListener('pageshow', shown)
    onStillHere?.()
  }
  const shown = (event: PageTransitionEvent) => {
    if (event.persisted) stillHere()
  }
  window.addEventListener('pageshow', shown)

  // Not waited for: it never answers once the page is on its way.
  stripe
    .redirectToCheckout({sessionId})
    .then(({error}) => {
      if (error) throw error
    })
    .catch(() => {
      // They've been to Stripe and back, so it did open.
      if (done) return
      logEvent('warn', 'checkout.redirect.failed', {})
      toast.error(
        'We couldn’t open the payment page. You haven’t been charged. Please try again, or email support@egghead.io.',
        {duration: 6000},
      )
      stillHere()
    })
}

// make a Stripe checkout session for a one-off Sellable Purchase
export const redirectToStandardCheckout = async (options: {
  priceId: string
  email: string
  stripeCustomerId?: string
  authToken?: string
  quantity?: number
  coupon?: string
  successPath?: string
  onStillHere?: () => void
  cancelPath?: string
}) => {
  const {
    priceId,
    email,
    authToken,
    coupon,
    quantity = 1,
    successPath,
    cancelPath,
  } = options
  const referralCookieToken = cookie.get('rc')

  const defaultSuccessPath = '/confirm/membership'
  const basePath = successPath || defaultSuccessPath
  const successUrl = `${process.env.NEXT_PUBLIC_DEPLOYMENT_URL}${basePath}?session_id={CHECKOUT_SESSION_ID}`

  const baseCancelPath = cancelPath || '/pricing'
  const cancelUrl = `${process.env.NEXT_PUBLIC_DEPLOYMENT_URL}${baseCancelPath}?stripe=cancelled`

  // TODO: if the only difference between this function and
  // `redirectToSubscriptionCheckout` is the URL path, then extract all
  // the duplicated details to avoid drift.
  return await axios
    .post(`${process.env.NEXT_PUBLIC_AUTH_DOMAIN}/api/v1/stripe/session`, {
      email,
      quantity,
      stripe_price_id: priceId,
      coupon,
      site: 'egghead.io',
      client_id: process.env.NEXT_PUBLIC_CLIENT_ID,
      success_url: successUrl,
      cancel_url: cancelUrl,
      metadata: {
        ...(!!referralCookieToken && {referralCookieToken}),
        email,
        authToken,
        // TODO: add something to metadata to signal lifetime purchase?
      },
    })
    .then(({data}) => {
      if (data.error) {
        console.error(data.error)
        throw new Error(data.error)
      } else {
        return goToStripe(data.id, options.onStillHere)
      }
    })
}

export const redirectToSubscriptionCheckout = async (options: {
  priceId: string
  email: string
  stripeCustomerId?: string
  authToken?: string
  quantity?: number
  coupon?: string
  successPath?: string
  onStillHere?: () => void
}) => {
  const {priceId, email, authToken, coupon, quantity = 1, successPath} = options
  const referralCookieToken = cookie.get('rc')

  const defaultSuccessPath = '/confirm/membership'
  const successUrl = `${process.env.NEXT_PUBLIC_DEPLOYMENT_URL}${
    successPath || defaultSuccessPath
  }?session_id={CHECKOUT_SESSION_ID}`

  return await axios
    .post(`${process.env.NEXT_PUBLIC_AUTH_DOMAIN}/api/v1/stripe/subscription`, {
      email,
      quantity,
      price_id: priceId,
      coupon,
      site: 'egghead.io',
      client_id: process.env.NEXT_PUBLIC_CLIENT_ID,
      success_url: successUrl,
      cancel_url: `${process.env.NEXT_PUBLIC_DEPLOYMENT_URL}/pricing?stripe=cancelled`,
      metadata: {
        ...(!!referralCookieToken && {referralCookieToken}),
        email,
        authToken,
      },
    })
    .then(({data}) => {
      if (data.error) {
        console.error(data.error)
        if (data.reason === CheckoutClosed.reason)
          throw new CheckoutClosed(data.error)
        throw new Error(data.error)
      } else {
        return goToStripe(data.id, options.onStillHere)
      }
    })
}
