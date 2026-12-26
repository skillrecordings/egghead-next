import {useState} from 'react'
import {useCommerceMachine} from '@/hooks/use-commerce-machine'
import type {Coupon, WorkshopForSale} from '@/types'

/** The coupon for the payment link: the visitor's own, or their country's. */
export function useWorkshopCoupon({
  workshop,
  hasYearlyProDiscount,
  couponCode,
}: {
  workshop: WorkshopForSale | null
  hasYearlyProDiscount: boolean
  couponCode: string | null
}) {
  const {availableCoupons} = useCommerceMachine()
  const [isPPPApplied, setIsPPPApplied] = useState(false)

  const parityCoupon: Coupon | undefined = availableCoupons?.['ppp']
  const countryName = parityCoupon?.coupon_region_restricted_to_name
  const isEarlyBird = Boolean(workshop?.isEarlyBird)
  const code = isPPPApplied ? parityCoupon?.coupon_code : couponCode

  return {
    couponToApply: {
      queryParam: code ? `?prefilled_promo_code=${code}` : '',
      type: isPPPApplied
        ? 'ppp'
        : hasYearlyProDiscount
        ? isEarlyBird
          ? 'earlyBird-member'
          : 'member'
        : isEarlyBird
        ? 'earlyBird-non-member'
        : 'non-member',
    },
    isPPPApplied,
    pppCouponAvailable: Boolean(
      countryName && parityCoupon?.coupon_region_restricted_to,
    ),
    countryName,
    parityCoupon,
    onApplyParityCoupon: () => setIsPPPApplied(true),
    onDismissParityCoupon: () => setIsPPPApplied(false),
  }
}
