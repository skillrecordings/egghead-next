/** @jest-environment jsdom */
import axios from '@/utils/configured-axios'
import {redirectToSubscriptionCheckout} from '@/api/stripe/stripe-checkout-redirect'
import {loadStripeScript} from '@/utils/load-stripe'

jest.mock('@/utils/configured-axios', () => ({
  __esModule: true,
  default: {post: jest.fn()},
}))

jest.mock('react-hot-toast', () => ({
  __esModule: true,
  default: {error: jest.fn()},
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

describe('a buyer who is still here', () => {
  const onStillHere = jest.fn()
  const redirectToCheckout = jest.fn()
  const show = (persisted: boolean) => {
    const event = new Event('pageshow')
    Object.defineProperty(event, 'persisted', {value: persisted})
    window.dispatchEvent(event)
  }

  beforeEach(() => {
    jest.clearAllMocks()
    jest.resetModules()
    process.env.NEXT_PUBLIC_STRIPE_PUBLIC_KEY = 'pk_test_fixture'
    window.Stripe = jest.fn(() => ({redirectToCheckout})) as any
  })

  // Loaded again, so with its own Stripe.
  const pay = () => {
    const post = require('@/utils/configured-axios').default.post
    post.mockResolvedValue({data: {id: 'cs_1'}})
    const checkout = require('@/api/stripe/stripe-checkout-redirect')
    return checkout.redirectToSubscriptionCheckout({
      priceId: 'price_1',
      email: 'a@example.com',
      onStillHere,
    })
  }
  const message = () => require('react-hot-toast').default.error

  it.each([
    ['says no', () => Promise.resolve({error: {message: 'no such session'}})],
    ['breaks', () => Promise.reject(new Error('no frame'))],
  ])('hears about it when Stripe %s', async (_, answer) => {
    redirectToCheckout.mockImplementation(answer)
    await pay()
    await settle()
    expect(message().mock.calls[0][0]).toContain('You haven’t been charged')
    expect(onStillHere).toHaveBeenCalledTimes(1)
  })

  it('can pay again after coming back', async () => {
    redirectToCheckout.mockReturnValue(new Promise(() => {}))
    await pay()
    show(false)
    expect(onStillHere).not.toHaveBeenCalled()
    show(true)
    show(true)
    expect(onStillHere).toHaveBeenCalledTimes(1)
    expect(message()).not.toHaveBeenCalled()
  })

  it('hears nothing from the first try after coming back', async () => {
    let answer: (no: Error) => void = () => {}
    redirectToCheckout.mockReturnValue(
      new Promise((_, reject) => (answer = reject)),
    )
    await pay()
    show(true)
    answer(new Error('too late'))
    await settle()
    expect(message()).not.toHaveBeenCalled()
    expect(onStillHere).toHaveBeenCalledTimes(1)
  })
})
