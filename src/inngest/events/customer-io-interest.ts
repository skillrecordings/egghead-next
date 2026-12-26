export const CUSTOMER_IO_INTEREST_EVENT = 'customer.io/interest'

// No tokens in here: Inngest keeps event data.
export type CustomerIoInterest = {
  name: typeof CUSTOMER_IO_INTEREST_EVENT
  data: {
    email: string
    /** Checked by /api/cio/interest. */
    attributes: Record<string, string | number>
  }
}
