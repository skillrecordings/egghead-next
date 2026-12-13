'use client'
import * as React from 'react'
import {FunctionComponent} from 'react'
import {useViewer} from '@/context/viewer-context'
import {redirectToSubscriptionCheckout} from '@/api/stripe/stripe-checkout-redirect'
import emailIsValid from '@/utils/email-is-valid'
import {track} from '@/utils/analytics'
import {useCommerceMachine} from '@/hooks/use-commerce-machine'
import {useMembershipCheckout} from '@/hooks/use-membership-checkout'
import {initialPlan, type Plan} from '@/lib/individual-checkout'
import NewMembershipLinks from '@/components/pricing/new-membership-links'
import {get} from 'lodash'
import {Coupon} from '@/types'
import {useRouter, useSearchParams} from 'next/navigation'
import SelectPlanNew from '@/components/pricing/select-plan-new'
import PoweredByStripe from '@/components/pricing/powered-by-stripe'
import ParityCouponMessage from '@/components/pricing/parity-coupon-message'
import isEmpty from 'lodash/isEmpty'
import toast from 'react-hot-toast'
import countries from 'i18n-iso-countries'
import enLocale from 'i18n-iso-countries/langs/en.json'

// Register English locale for country name lookups
countries.registerLocale(enLocale)

const PricingWidget: FunctionComponent<{
  classicPlan?: Plan
  restart?: boolean
}> = ({classicPlan, restart}) => {
  const {viewer, authToken} = useViewer()
  const checkout = useMembershipCheckout()

  const router = useRouter()
  const params = useSearchParams()
  const stripeParam = params?.get('stripe')

  const [loaderOn, setLoaderOn] = React.useState<boolean>(false)

  React.useEffect(() => {
    if (stripeParam === 'cancelled') {
      track('checkout: cancelled from stripe')
    } else {
      track('visited pricing')
    }
  }, [stripeParam])

  const {
    state,
    send,
    priceId,
    quantity,
    prices,
    availableCoupons,
    currentPlan,
  } = useCommerceMachine({initialPlan: initialPlan(classicPlan)})

  // machine-derived states
  const pricesLoading = !state.matches('pricesLoaded')
  const pppCouponIsApplied =
    state.matches('pricesLoaded.withPPPCoupon') ||
    (pricesLoading && state.context?.couponToApply?.couponType === 'ppp')

  // machine-derived data
  const parityCoupon = availableCoupons?.['ppp']

  const countryCode = get(parityCoupon, 'coupon_region_restricted_to')
  const countryName = get(parityCoupon, 'coupon_region_restricted_to_name')

  // Fallback: If countryName is missing but we have a countryCode, use i18n-iso-countries to get the name
  const displayCountryName =
    countryName ||
    (countryCode && countries.getName(countryCode, 'en')) ||
    countryCode

  const pppCouponAvailable =
    !isEmpty(displayCountryName) &&
    !isEmpty(countryCode) &&
    !isEmpty(parityCoupon)
  const pppCouponEligible = quantity === 1

  const appliedCoupon = get(state.context.pricingData, 'applied_coupon')
  const plan =
    restart || pricesLoading
      ? null
      : checkout.offerFor({
          priceId,
          quantity,
          currentPlan,
          hasCoupon: Boolean(
            appliedCoupon || state.context.couponToApply || pppCouponIsApplied,
          ),
        })

  // handlers
  const onApplyParityCoupon = () => {
    send('APPLY_PPP_COUPON')
  }

  const onDismissParityCoupon = () => {
    send('REMOVE_PPP_COUPON')
  }

  const onClickCheckout = async (createAccount = false) => {
    if (!priceId || pricesLoading || checkout.busy || loaderOn) return
    if (currentPlan && currentPlan.stripe_price_id !== priceId) return
    track('checkout: selected plan', {
      priceId: priceId,
    })

    if (viewer?.is_pro || viewer?.is_instructor) {
      const message = `You already have pro access with this account (${viewer?.email}). Please contact support@egghead.io if you need help with your membership.`

      toast.error(message, {
        duration: 6000,
        icon: '❌',
      })

      // The signed-in viewer already has access, return early instead
      // of sending the user to a Stripe Checkout Session.
      return
    }
    await checkout.begin(createAccount ? null : plan, () => {
      if (emailIsValid(viewer?.email)) {
        track('checkout: valid email present', {
          priceId: priceId,
        })
        track('checkout: redirect to stripe', {
          priceId,
        })
        return redirectToSubscriptionCheckout({
          priceId,
          email: viewer.email,
          authToken,
          quantity,
          coupon: state.context.couponToApply?.couponCode,
        })
      } else {
        track('checkout: get email', {
          priceId: priceId,
        })

        const couponCode = state.context.couponToApply?.couponCode

        router.push(
          '/pricing/email?' +
            new URLSearchParams({
              priceId,
              quantity: quantity.toString(),
              ...(couponCode && {coupon: couponCode}),
            }),
        )
        setLoaderOn(true)
      }
    })
  }

  return (
    <div className="flex flex-col items-center">
      <NewMembershipLinks />
      {checkout.error && (
        <p role="alert" className="my-3 max-w-sm text-center">
          {checkout.error}
        </p>
      )}
      <div className="relative p-2 bg-gray-100 rounded-md shadow-lg dark:bg-gray-800 dark:shadow-none">
        <SelectPlanNew
          prices={prices}
          pricesLoading={pricesLoading}
          handleClickGetAccess={() => {
            send({type: 'CONFIRM_PRICE', onClickCheckout})
          }}
          quantityAvailable={true}
          onQuantityChanged={(quantity: number) => {
            send({type: 'CHANGE_QUANTITY', quantity})
          }}
          onPriceChanged={(priceId: string) => {
            send({type: 'SWITCH_PRICE', priceId})
          }}
          currentPlan={currentPlan}
          currentQuantity={quantity}
          loaderOn={loaderOn || checkout.busy}
          handoff={
            plan ? (
              <p className="mt-4 text-center text-sm">
                Sign in to watch Pro lessons and manage your plan on the new
                egghead.
                {!viewer && (
                  <button
                    type="button"
                    className="mt-2 block w-full underline"
                    disabled={loaderOn || checkout.busy}
                    onClick={() =>
                      send({
                        type: 'CONFIRM_PRICE',
                        onClickCheckout: () => onClickCheckout(true),
                      })
                    }
                  >
                    New here? Create an account with this plan
                  </button>
                )}
              </p>
            ) : null
          }
          appliedCoupon={appliedCoupon}
          isPPP={pppCouponIsApplied}
        />
      </div>
      {pppCouponAvailable && pppCouponEligible && (
        <div className="max-w-screen-md pb-5 mx-auto mt-4">
          <ParityCouponMessage
            coupon={parityCoupon as Coupon}
            countryName={displayCountryName as string}
            onApply={onApplyParityCoupon}
            onDismiss={onDismissParityCoupon}
            isPPP={pppCouponIsApplied}
          />
        </div>
      )}
      <div className="flex sm:flex-row flex-col items-center py-24 sm:space-x-5 sm:space-y-0 space-y-5">
        <PoweredByStripe />
        <div className="text-sm">30 day money back guarantee</div>
      </div>
    </div>
  )
}

export default PricingWidget
