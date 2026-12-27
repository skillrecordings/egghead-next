import * as React from 'react'
import {useViewer} from '@/context/viewer-context'
import cookie from '@/utils/cookies'
import {logEvent} from '@/utils/structured-log'
import {CheckoutClosed} from '@/lib/checkout-closed'
import {
  checkoutHost,
  checkoutMode,
  individualPlan,
  individualPricing,
  membershipSite,
  type Plan,
} from '@/lib/individual-checkout'
import type {PricingPlan} from '@/types'

const onMainSite = () =>
  checkoutMode() !== 'off' &&
  window.location.protocol === 'https:' &&
  checkoutHost(window.location.host)

function referred() {
  return ['rc', 'af', 'signed_af'].some((key) => Boolean(cookie.get(key)))
}

export function useMembershipCheckout() {
  const viewerState = useViewer()
  const [offer, setOffer] = React.useState(false)
  const [busy, setBusy] = React.useState(false)
  const [error, setError] = React.useState('')
  const active = React.useRef(false)
  React.useEffect(() => {
    setOffer(onMainSite() && checkoutMode() === '1' && !referred())
  }, [])

  function offerFor(input: {
    currentPlan: PricingPlan
    priceId?: string
    quantity: number
    hasCoupon: boolean
  }) {
    if (!offer) return null
    return individualPlan({
      ...input,
      referral: referred(),
      params: new URLSearchParams(window.location.search),
    })
  }

  function rateLimited(stage: 'account' | 'subscription') {
    logEvent('warn', 'checkout.rate_limited', {stage, status: 429})
    setError('Too many attempts. Wait a moment and try again.')
  }

  async function begin(plan: Plan | null, classic: () => Promise<void> | void) {
    if (active.current) return
    setError('')
    active.current = true
    setBusy(true)
    try {
      if (!onMainSite()) {
        await classic()
        return
      }
      const {viewer, authToken, loading} = viewerState
      if (loading || (viewer && !viewer.id)) {
        setError('Your account is still loading. Please try again in a moment.')
        return
      }
      const requested = referred() ? null : plan
      const response = await fetch('/api/users/membership-checkout', {
        method: 'POST',
        credentials: 'same-origin',
        redirect: 'error',
        headers: {
          'Content-Type': 'application/json',
          ...(authToken ? {Authorization: 'Bearer ' + authToken} : {}),
        },
        body: JSON.stringify({plan: requested, viewerId: viewer?.id ?? null}),
        signal: AbortSignal.timeout(10000),
      })
      if (response.status === 429) return rateLimited('account')
      if (!response.ok) throw new Error('Route unavailable')
      const {route} = await response.json()
      if (route === 'individual' && requested) {
        window.location.assign(individualPricing(requested))
      } else if (route === 'profile') {
        window.location.assign(membershipSite + '/profile')
      } else if (route === 'covered') {
        setError('You already have Pro access. Sign in to watch your lessons.')
        return
      } else if (route === 'pending') {
        setError(
          'A checkout is already in progress. Return to that tab or check your membership before paying again.',
        )
        return
      } else if (route === 'classic') {
        await classic()
        return
      } else {
        throw new Error('Unexpected checkout route')
      }
    } catch (problem) {
      if (problem instanceof CheckoutClosed) {
        setError(problem.message)
        return
      }
      logEvent('warn', 'checkout.handoff.failed', {stage: 'before_redirect'})
      setError(
        'We couldn’t confirm your checkout. Refresh the page or contact support@egghead.io before trying again.',
      )
    } finally {
      setBusy(false)
      active.current = false
    }
  }
  return {offerFor, begin, busy, error, rateLimited}
}
