import {z} from 'zod'

export const STRIPE_WEBHOOK_EVENT = 'stripe/webhook-event'

export type StripeWebhook = {
  name: typeof STRIPE_WEBHOOK_EVENT
  data: {
    event: StripeWebhookEvent
  }
}

// Define a schema for customer_details to ensure it's properly typed
const CustomerDetailsSchema = z
  .object({
    email: z.string().nullish(),
    name: z.string().nullish(),
    address: z.any().optional(),
    phone: z.string().nullish(),
    tax_exempt: z.string().nullish(),
    tax_ids: z.array(z.any()).nullish(),
  })
  .passthrough()

export const StripeWebhookEventSchema = z
  .object({
    id: z.string(),
    object: z.string(),
    api_version: z.string(),
    created: z.number(),
    type: z.string(),
    data: z.object({
      object: z
        .object({
          id: z.string(),
          plan: z.any().optional(),
          customer: z.string().nullable(),
          customer_details: CustomerDetailsSchema.nullish(),
          current_period_start: z.number().optional(),
          current_period_end: z.number().optional(),
          // Add other common fields that might be needed
          line_items: z.any().optional(),
          amount_total: z.number().nullish(),
          payment_intent: z.any().optional(),
          mode: z.string().optional(),
          status: z.string().nullish(),
        })
        .passthrough(), // Allow any other properties
      previous_attributes: z.any(),
    }),
  })
  .passthrough() // Allow any other properties at the top level

export type StripeWebhookEvent = z.infer<typeof StripeWebhookEventSchema>
