import {z} from 'zod'

export const CUSTOMER_IO_IDENTIFY_EVENT = 'customer.io/identify'

// No tokens in here: Inngest keeps event data.
export const customerIoIdentifySchema = z.object({
  email: z.string().optional(),
  id: z.string().optional(),
  selectedInterests: z.record(z.union([z.number(), z.string()])),
})

export type CustomerIoIdentify = {
  name: typeof CUSTOMER_IO_IDENTIFY_EVENT
  data: z.infer<typeof customerIoIdentifySchema>
}
