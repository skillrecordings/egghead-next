import {trpc} from '@/app/_trpc/client'
import {useViewer} from '@/context/viewer-context'

/** A workshop, and the price for whoever is looking at it. */
export function useWorkshopSale(flag: string) {
  const {viewer, loading} = useViewer()
  const {data: workshop, isLoading} = trpc.featureFlag.workshopForSale.useQuery(
    {flag},
  )
  const isSaleLive = Boolean(workshop?.isSaleLive)

  // Signed out, it's the public price, which came with the workshop.
  const asksForOffer = isSaleLive && Boolean(viewer)
  const {data, isLoading: isOfferLoading} =
    trpc.featureFlag.workshopOffer.useQuery({flag}, {enabled: asksForOffer})
  // It keeps the last answer when a sign-in ends.
  const offer = asksForOffer ? data : undefined

  return {
    workshop: workshop ?? null,
    isSaleLive,
    isLiveWorkshopLoading:
      isLoading || loading || (asksForOffer && isOfferLoading),
    hasYearlyProDiscount: Boolean(offer?.isYearlyMember),
    isMonthlyOrQuarterly: Boolean(offer?.isMonthlyOrQuarterly),
    couponCode: (offer ?? workshop)?.couponCode ?? null,
  }
}
