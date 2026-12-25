/** @jest-environment jsdom */
import axios from '@/utils/configured-axios'
import {redirectToSubscriptionCheckout} from '@/api/stripe/stripe-checkout-redirect'
import {loadStripeScript} from '@/utils/load-stripe'

jest.mock('@/utils/configured-axios', () => ({
  __esModule: true,
  default: {post: jest.fn()},
}))

const tags = () =>
  document.querySelectorAll<HTMLScriptElement>(
    'script[src^="https://js.stripe.com"]',
  )

const settle = () => new Promise((resolve) => setTimeout(resolve))

test('a buyer can pay after a failed load', async () => {
  process.env.NEXT_PUBLIC_STRIPE_PUBLIC_KEY = 'pk_test_fixture'
  jest.mocked(axios.post).mockResolvedValue({data: {id: 'cs_1'}})
  const pay = () =>
    redirectToSubscriptionCheckout({priceId: 'price_1', email: 'a@example.com'})

  // As every page does when it opens.
  const opened = loadStripeScript()
  expect(loadStripeScript()).toBe(opened)
  expect(tags()).toHaveLength(1)
  tags()[0].dispatchEvent(new Event('error'))
  await expect(opened).rejects.toThrow('Failed to load Stripe.js')
  expect(tags()).toHaveLength(0)

  // Still blocked: whoever asked hears about it.
  const refused = pay()
  await settle()
  expect(tags()).toHaveLength(1)
  tags()[0].dispatchEvent(new Event('error'))
  await expect(refused).rejects.toThrow('Failed to load Stripe.js')

  const redirectToCheckout = jest.fn(() => new Promise(() => {}))
  const paid = pay()
  await settle()
  window.Stripe = jest.fn(() => ({redirectToCheckout})) as any
  tags()[0].dispatchEvent(new Event('load'))
  // Going to Stripe never answers. The page has to be done by then, or it
  // can't pay again when the buyer comes back to it.
  await paid
  expect(redirectToCheckout).toHaveBeenCalledWith({sessionId: 'cs_1'})
  expect(tags()).toHaveLength(1)
})
