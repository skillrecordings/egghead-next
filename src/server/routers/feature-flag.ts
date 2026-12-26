import {router, baseProcedure} from '../trpc'
import {z} from 'zod'
import {getSaleBannerFeatureFlag} from '@/lib/feature-flags'
import {getHeaderBannerData} from '@/server/header-banners'
import {workshopForSale, workshopOffer} from '@/server/workshop-offer'

export const featureFlagRouter = router({
  headerBanners: baseProcedure.query(async ({ctx}) => {
    const requestId =
      ctx?.req?.headers?.get('x-egghead-request-id') ??
      ctx?.req?.headers?.get('x-vercel-id') ??
      undefined

    const logContext = {
      request_id: requestId,
      route: 'trpc.featureFlag.headerBanners',
    }

    return getHeaderBannerData(logContext)
  }),
  isLiveWorkshopSale: baseProcedure
    .input(
      z.object({
        flag: z.string(),
      }),
    )
    .query(async ({input, ctx}) => {
      return getSaleBannerFeatureFlag(input.flag, 'saleBanner')
    }),
  isEarlyBirdWorkshopSale: baseProcedure
    .input(
      z.object({
        flag: z.string(),
      }),
    )
    .query(async ({input, ctx}) => {
      return getSaleBannerFeatureFlag(input.flag, 'earlyBirdBanner')
    }),
  workshopForSale: baseProcedure
    .input(z.object({flag: z.string()}))
    .query(({input}) => workshopForSale(input.flag)),
  workshopOffer: baseProcedure
    .input(z.object({flag: z.string()}))
    .query(({input, ctx}) => workshopOffer(input.flag, ctx?.userToken)),
})
