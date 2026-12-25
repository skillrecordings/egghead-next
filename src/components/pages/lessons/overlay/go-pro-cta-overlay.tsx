import React, {FunctionComponent} from 'react'
import Link from 'next/link'
import ProMemberFeatures from '@/components/pro-member-features'
import {Coupon, LessonResource} from '@/types'
import {track} from '@/utils/analytics'
import {useCommerceMachine} from '@/hooks/use-commerce-machine'
import {useMembershipCheckout} from '@/hooks/use-membership-checkout'
import NewMembershipLinks from '@/components/pricing/new-membership-links'
import {PlanPrice} from '@/components/pricing/select-plan-new/index'
import SmallParityCouponMessage from './small-parity-coupon-message'
import get from 'lodash/get'
import isEmpty from 'lodash/isEmpty'
import first from 'lodash/first'
import {useViewer} from '@/context/viewer-context'
import emailIsValid from '@/utils/email-is-valid'
import {redirectToSubscriptionCheckout} from '@/api/stripe/stripe-checkout-redirect'
import {StripeAccount} from '@/types'
import * as Yup from 'yup'
import {FormikProps, useFormik} from 'formik'
import Spinner from '@/components/spinner'
import ConfirmMembership from './confirm-membership'
import {useRouter} from 'next/router'
import noop from '@/utils/noop'
import OverlayWrapper from '@/components/pages/lessons/overlay/wrapper'
import {usePathname} from 'next/navigation'

type JoinCTAProps = {
  lesson: {
    slug: string
    collection?: {
      title: string
    }
  }
  viewLesson?: Function
}

type FormikValues = {
  email: string
}

const GoProCtaOverlay: FunctionComponent<
  React.PropsWithChildren<JoinCTAProps>
> = ({lesson}) => {
  const pathname = usePathname()
  const {collection} = lesson

  const {viewer, authToken} = useViewer()
  const checkout = useMembershipCheckout()
  const {state, send, priceId, quantity, availableCoupons, currentPlan} =
    useCommerceMachine({initialPlan: 'monthlyPrice'})

  const [loaderOn, setLoaderOn] = React.useState<boolean>(false)

  let primaryCtaText: string

  const formik: FormikProps<FormikValues> = useFormik<FormikValues>({
    initialValues: {
      email: viewer?.email ?? '',
    },
    validationSchema: Yup.object({
      email: Yup.string().email('Invalid email').required('Required'),
    }),
    onSubmit: async () => {
      track('checkout: membership cta on blocked lesson', {
        lesson: lesson.slug,
        cta: primaryCtaText,
        location: 'lesson overlay',
      })
      send({type: 'CONFIRM_PRICE', onClickCheckout})
    },
  })

  const viewerEmail = viewer?.email
  React.useEffect(() => {
    if (!isEmpty(viewerEmail)) {
      formik.setFieldValue('email', viewerEmail)
    }
  }, [viewerEmail])

  const pricesLoading = !state.matches('pricesLoaded')
  const pppCouponIsApplied =
    state.matches('pricesLoaded.withPPPCoupon') ||
    (pricesLoading && state.context?.couponToApply?.couponType === 'ppp')

  // machine-derived data
  const parityCoupon = availableCoupons?.['ppp']

  const countryCode = get(parityCoupon, 'coupon_region_restricted_to')
  const countryName = get(parityCoupon, 'coupon_region_restricted_to_name')

  const pppCouponAvailable =
    !isEmpty(countryName) && !isEmpty(countryCode) && !isEmpty(parityCoupon)
  const pppCouponEligible = quantity === 1
  const plan = pricesLoading
    ? null
    : checkout.offerFor({
        priceId,
        currentPlan,
        quantity,
        hasCoupon: Boolean(
          state.context.pricingData?.applied_coupon ||
            state.context.couponToApply ||
            pppCouponIsApplied,
        ),
      })

  // handlers
  const onApplyParityCoupon = () => {
    track('checkout: ppp coupon applied', {
      countryCode,
      countryName,
    })
    send('APPLY_PPP_COUPON')
  }

  const onDismissParityCoupon = () => {
    track('checkout: ppp coupon dismissed', {
      countryCode,
      countryName,
    })
    send('REMOVE_PPP_COUPON')
  }

  const onClickCheckout = async () => {
    if (
      !priceId ||
      loaderOn ||
      checkout.busy ||
      currentPlan.stripe_price_id !== priceId
    )
      return
    if (!formik.values.email) return

    let leaveSpinningForRedirect: boolean = false

    setLoaderOn(true)

    try {
      await track('checkout: selected plan', {
        lesson: lesson.slug,
        priceId: priceId,
        location: 'lesson overlay',
      })

      if (emailIsValid(formik.values.email)) {
        await track('checkout: valid email present', {
          priceId: priceId,
          location: 'lesson overlay',
        })
        // A typed address is for account creation only. Existing accounts
        // can subscribe on the new site without sending it a lesson URL.
        await checkout.begin(viewer ? plan : null, async () => {
          await track('checkout: redirect to stripe', {
            lesson: lesson.slug,
            priceId,
            location: 'lesson overlay',
          })

          leaveSpinningForRedirect = true
          await redirectToSubscriptionCheckout({
            priceId,
            email: formik.values.email,
            authToken,
            quantity,
            coupon: state.context.couponToApply?.couponCode,
            successPath: pathname ?? undefined,
            onStillHere: () => {
              leaveSpinningForRedirect = false
              setLoaderOn(false)
            },
          }).catch((error) => {
            // `begin` shows the error and doesn't pass it on.
            leaveSpinningForRedirect = false
            throw error
          })
        })
      } else {
        // we don't have a valid email for the checkout
        await track('checkout: unable to proceed, no valid email', {
          lesson: lesson.slug,
          email: formik.values.email,
          location: 'lesson overlay',
        })
      }
    } catch (e) {
      leaveSpinningForRedirect = false
      throw e
    } finally {
      setLoaderOn(leaveSpinningForRedirect || false)
    }
  }

  switch (true) {
    case !isEmpty(collection):
      primaryCtaText = `Level up with ${collection?.title} right now.`
      break
    default:
      primaryCtaText = 'Ready to take your career to the next level?'
  }

  return (
    <div className="flex flex-col items-center justify-center w-full h-full sm:py-24 py-8">
      <div className="relative grid items-center max-w-screen-md grid-cols-1 gap-8 p-4 py-8 sm:grid-cols-2 sm:py-4 sm:gap-16">
        <form
          onSubmit={formik.handleSubmit}
          className="flex flex-col items-center w-full h-full sm:items-stretch"
        >
          <h2 className="pb-2 text-xs font-medium tracking-wide text-center uppercase leading-tighter text-amber-400">
            This lesson is for members only
          </h2>
          <h1 className="sm:text-2xl text-xl leading-tighter font-medium text-center sm:max-w-[17ch]">
            {primaryCtaText}
          </h1>
          <div className="flex items-end justify-center w-full py-5">
            <PlanPrice pricesLoading={pricesLoading} plan={currentPlan} />
            {!pricesLoading && <span className="pl-1 sm:text-lg">/ month</span>}
          </div>
          <NewMembershipLinks lesson={lesson.slug} />
          {checkout.error && <p role="alert">{checkout.error}</p>}
          {plan && !viewer && (
            <Link className="mb-4 text-sm underline" href="/pricing">
              Have a free account? See individual plans
            </Link>
          )}
          {plan && viewer && (
            <p className="mb-2 text-sm">
              Sign in and watch on the new egghead site.
            </p>
          )}
          {isEmpty(viewer) && (
            <div className="relative flex items-center w-full text-gray-400 dark:text-white">
              <svg
                className="absolute w-5 h-5 left-3"
                xmlns="http://www.w3.org/2000/svg"
                viewBox="0 0 20 20"
                fill="currentColor"
                aria-hidden
              >
                <path d="M2.003 5.884L10 9.882l7.997-3.998A2 2 0 0016 4H4a2 2 0 00-1.997 1.884z" />
                <path d="M18 8.118l-8 4-8-4V14a2 2 0 002 2h12a2 2 0 002-2V8.118z" />
              </svg>
              <input
                id="email"
                type="email"
                value={formik.values.email}
                onChange={formik.handleChange}
                onBlur={formik.handleBlur}
                placeholder="you@company.com"
                className="block w-full py-3 pl-10 text-black placeholder-gray-400 border-gray-600 rounded-md shadow-sm dark:bg-black bg-opacity-20 dark:text-white focus:ring-indigo-500 focus:border-blue-500"
                required
              />
            </div>
          )}
          <button
            className={`px-10 py-4 mt-5 h-[60px] font-medium flex justify-center items-center text-white transition-all duration-300 ease-in-out bg-blue-600 rounded-md hover:bg-blue-700 hover:scale-105 ${
              pricesLoading
                ? 'opacity-60 cursor-default'
                : 'hover:bg-blue-700 hover:scale-105'
            }`}
            type="submit"
            disabled={loaderOn || pricesLoading || checkout.busy}
          >
            {loaderOn || pricesLoading ? (
              <Spinner className="absolute text-white" size={6} />
            ) : (
              'Access this Course'
            )}
          </button>
          <div className="flex justify-center">
            <Link
              href="/pricing"
              passHref
              className="flex items-center py-1 mt-4 text-xs transition-all duration-200 ease-in-out group opacity-80 hover:opacity-100"
            >
              Pay yearly or quarterly{' '}
              <i
                className="transition-all duration-200 ease-in-out scale-75 gg-arrow-right group-hover:translate-x-1"
                aria-hidden
              />
            </Link>
          </div>
        </form>
        <div className="flex flex-col w-full h-full">
          <ProMemberFeatures />
          <figure className="py-2 mt-5">
            <blockquote className="italic text-light opacity-80">
              ”Just following along with egghead tutorials, I got a new job and
              am now able to write an open source library.“
            </blockquote>
            <figcaption className="flex items-center pt-1 text-sm italic opacity-50">
              — Zhentian Wan
            </figcaption>
          </figure>
        </div>
      </div>
      {pppCouponAvailable && pppCouponEligible && (
        <div className="bottom-0 w-full max-w-screen-lg sm:p-5 xl:absolute">
          <SmallParityCouponMessage
            isLoading={pricesLoading}
            coupon={parityCoupon as Coupon}
            countryName={countryName as string}
            onApply={onApplyParityCoupon}
            onDismiss={onDismissParityCoupon}
            isPPP={pppCouponIsApplied}
          />
        </div>
      )}
    </div>
  )
}

const OverlayParent: FunctionComponent<
  React.PropsWithChildren<JoinCTAProps>
> = ({viewLesson = noop, lesson}) => {
  const {query} = useRouter()

  const {session_id} = query

  return (
    <OverlayWrapper>
      {session_id ? (
        <ConfirmMembership
          lesson={lesson}
          sessionId={session_id as string}
          viewLesson={viewLesson}
        />
      ) : (
        <GoProCtaOverlay lesson={lesson} />
      )}
    </OverlayWrapper>
  )
}

export default OverlayParent
