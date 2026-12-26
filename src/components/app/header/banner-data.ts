import type {BannerWorkshop} from '@/types'

export type HeaderBannerData = {
  lifetimeSaleEnabled: boolean
  cursorWorkshopSaleEnabled: boolean
  claudeCodeWorkshopSaleEnabled: boolean
  codexWorkshopSaleEnabled: boolean
  softwareFactoryWorkshopSaleEnabled: boolean
  cursorWorkshopEarlyBirdEnabled: boolean
  cursorWorkshop: BannerWorkshop | null
  claudeCodeWorkshop: BannerWorkshop | null
  codexWorkshop: BannerWorkshop | null
  softwareFactoryWorkshop: BannerWorkshop | null
}
