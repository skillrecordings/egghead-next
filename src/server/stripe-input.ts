import {TRPCError} from '@trpc/server'
import {z} from 'zod'

export const checkoutSessionIdSchema = z
  .string()
  .min(8)
  .max(255)
  .regex(/^cs_[A-Za-z0-9_]+$/)

export const stripeCustomerIdSchema = z
  .string()
  .min(8)
  .max(255)
  .regex(/^cus_[A-Za-z0-9]+$/)

/** Keep expected Stripe misses out of the internal-error path. */
export async function stripeRequest<T>(request: () => Promise<T>): Promise<T> {
  try {
    return await request()
  } catch (error) {
    if (
      error &&
      typeof error === 'object' &&
      'code' in error &&
      error.code === 'resource_missing'
    ) {
      throw new TRPCError({
        code: 'NOT_FOUND',
        message: 'Stripe resource not found',
      })
    }
    throw error
  }
}

// Stripe keeps an unpaid checkout open for 24 hours, counted from when it was
// opened. One hour more, so nobody who pays at the last minute is turned away.
const CHECKOUT_LOOKUP_SECONDS = 25 * 60 * 60

/** The confirm pages only need a checkout right after paying. */
export function recentCheckout<T>(session: T): NonNullable<T> {
  // Stripe always sends it. Our version of its types doesn't list it.
  const created = (session as {created?: number} | null | undefined)?.created
  const oldest = Date.now() / 1000 - CHECKOUT_LOOKUP_SECONDS
  if (session && created !== undefined && created >= oldest) return session
  throw new TRPCError({
    code: 'NOT_FOUND',
    message: 'Stripe resource not found',
  })
}

export function checkoutCustomerId(customer: unknown): string {
  if (typeof customer === 'string' && customer.startsWith('cus_')) {
    return customer
  }
  if (customer && typeof customer === 'object' && 'id' in customer) {
    return checkoutCustomerId(customer.id)
  }
  throw new TRPCError({
    code: 'BAD_REQUEST',
    message: 'Checkout has no customer',
  })
}
