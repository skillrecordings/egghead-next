/** @jest-environment jsdom */
import * as React from 'react'
import {act, fireEvent, render, screen, waitFor} from '@testing-library/react'
import GoProCtaOverlay from '@/components/pages/lessons/overlay/go-pro-cta-overlay'
import {redirectToSubscriptionCheckout} from '@/api/stripe/stripe-checkout-redirect'

const mockViewer = {id: 1, email: 'member@example.com'}
jest.mock('@/context/viewer-context', () => ({
  useViewer: () => ({viewer: mockViewer, authToken: 'made-up'}),
}))
jest.mock('@/api/stripe/stripe-checkout-redirect', () => ({
  redirectToSubscriptionCheckout: jest.fn(),
}))
jest.mock('@/utils/analytics', () => ({
  track: jest.fn().mockResolvedValue(true),
}))
jest.mock('next/navigation', () => ({usePathname: () => '/lessons/one'}))
jest.mock('next/router', () => ({useRouter: () => ({query: {}})}))
jest.mock('next/legacy/image', () => () => null)
jest.mock('@/components/spinner', () => () => null)
jest.mock('@/components/pricing/parity-coupon-message', () => () => null)
jest.mock('@/hooks/use-commerce-machine', () => ({
  useCommerceMachine: () => ({
    state: {matches: () => true, context: {}},
    send: ({onClickCheckout}: {onClickCheckout: () => void}) =>
      onClickCheckout(),
    priceId: 'price_1',
    quantity: 1,
    availableCoupons: {},
    currentPlan: {stripe_price_id: 'price_1', price: 25},
  }),
}))

const checkout = jest.mocked(redirectToSubscriptionCheckout)
const button = () =>
  document.querySelector<HTMLButtonElement>('button[type=submit]')!

beforeEach(() => {
  checkout.mockReset()
  render(<GoProCtaOverlay lesson={{slug: 'one'} as any} />)
})

test('a buyer can try again when checkout fails', async () => {
  checkout.mockRejectedValueOnce(new Error('Request failed'))
  fireEvent.click(button())
  expect(await screen.findByRole('alert')).toBeTruthy()
  await waitFor(() => expect(button().disabled).toBe(false))

  checkout.mockResolvedValueOnce(undefined)
  fireEvent.click(button())
  await waitFor(() => expect(checkout).toHaveBeenCalledTimes(2))
})

test('the button waits while the page is leaving, and works after coming back', async () => {
  checkout.mockResolvedValue(undefined)
  fireEvent.click(button())
  await waitFor(() => expect(checkout).toHaveBeenCalledTimes(1))
  await act(async () => {})
  expect(button().disabled).toBe(true)

  act(() => checkout.mock.calls[0][0].onStillHere!())
  expect(button().disabled).toBe(false)
})
