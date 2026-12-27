/** @jest-environment jsdom */
import * as React from 'react'
import {fireEvent, render, screen} from '@testing-library/react'
import axios from '@/utils/configured-axios'
import {redirectToSubscriptionCheckout} from '@/api/stripe/stripe-checkout-redirect'
import {useMembershipCheckout} from '@/hooks/use-membership-checkout'
import {logEvent} from '@/utils/structured-log'

jest.mock('@/context/viewer-context', () => ({
  useViewer: () => ({viewer: null, loading: false}),
}))
jest.mock('@/utils/structured-log', () => ({logEvent: jest.fn()}))
jest.mock('@/utils/configured-axios', () => ({
  __esModule: true,
  default: {post: jest.fn()},
}))

const closed = 'Checkout is closed for a short while. You haven’t been charged.'
const general = /We couldn’t confirm your checkout/

function Buy() {
  const checkout = useMembershipCheckout()
  const pay = () =>
    redirectToSubscriptionCheckout({priceId: 'price_1', email: 'a@example.com'})
  return (
    <>
      <button
        disabled={checkout.busy}
        onClick={() => checkout.begin(null, pay)}
      >
        Buy
      </button>
      {checkout.error && <p role="alert">{checkout.error}</p>}
    </>
  )
}

async function buy(data: object) {
  jest.mocked(axios.post).mockResolvedValue({data})
  jest.spyOn(console, 'error').mockImplementation(() => {})
  render(<Buy />)
  fireEvent.click(screen.getByRole('button'))
  return (await screen.findByRole('alert')).textContent
}

afterEach(() => jest.clearAllMocks())

test('says what Rails says when checkout is closed, and they can try again', async () => {
  expect(await buy({error: closed, reason: 'checkout_closed'})).toBe(closed)
  expect(logEvent).not.toHaveBeenCalled()
  expect(screen.getByRole<HTMLButtonElement>('button').disabled).toBe(false)
})

test.each([
  ['no reason', {error: 'cus_123 has no card'}],
  ['another reason', {error: 'Something else', reason: 'typo'}],
])('keeps the general message for an error with %s', async (_, data) => {
  expect(await buy(data)).toMatch(general)
  expect(logEvent).toHaveBeenCalledWith('warn', 'checkout.handoff.failed', {
    stage: 'before_redirect',
  })
})
