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
