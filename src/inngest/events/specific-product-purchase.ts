import {z} from 'zod'

export const SPECIFIC_PRODUCT_PURCHASE_EVENT =
  'commerce/specific-product-purchase'

export type SpecificProductPurchase = {
  name: typeof SPECIFIC_PRODUCT_PURCHASE_EVENT
  data: SpecificProductPurchaseEvent
}

export const SpecificProductPurchaseEventSchema = z.object({
  provider: z.literal('stripe'),
  checkoutSessionId: z.string(),
  productId: z.string(),
  productName: z.string(),
  priceId: z.string(),
  customerId: z.string(),
  stripeChargeIdentifier: z.string(),
  // Postmark knows better than we do which addresses it can send to.
  customerEmail: z.string().min(1),
  customerName: z.string().optional(),
  stripeEventId: z.string().optional(),
  amountTotal: z.number().nullish(),
})

export type SpecificProductPurchaseEvent = z.infer<
  typeof SpecificProductPurchaseEventSchema
>
