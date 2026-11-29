import {TRPCError} from '@trpc/server'
import {loadCurrentUser, loadUserAccounts} from '@/lib/users'

// sec-20261129-176: Stripe tRPC procedures took Stripe ids from the input and
// returned customer data (and a billing-portal session) to anyone. Every
// customer-scoped read now resolves the caller through Rails first and only
// serves Stripe customers attached to one of the caller's own accounts.

export type ViewerStripeCustomers = {
  userId: number
  customerIds: Set<string>
}

type Loaders = {
  loadCurrentUser: typeof loadCurrentUser
  loadUserAccounts: typeof loadUserAccounts
}

const defaultLoaders: Loaders = {loadCurrentUser, loadUserAccounts}

export async function viewerStripeCustomers(
  token: string | undefined,
  loaders: Loaders = defaultLoaders,
): Promise<ViewerStripeCustomers> {
  if (!token) throw new TRPCError({code: 'UNAUTHORIZED'})

  let user: any
  try {
    user = await loaders.loadCurrentUser(token)
  } catch {
    throw new TRPCError({code: 'UNAUTHORIZED'})
  }
  const userId = Number(user?.id)
  if (!Number.isInteger(userId) || userId <= 0) {
    throw new TRPCError({code: 'UNAUTHORIZED'})
  }

  const accounts = (await loaders.loadUserAccounts({token, user_id: userId})) ?? []
  const customerIds = new Set<string>()
  for (const account of accounts as Array<{stripe_customer_id?: unknown}>) {
    const id = account?.stripe_customer_id
    if (typeof id === 'string' && id.startsWith('cus_')) customerIds.add(id)
  }
  return {userId, customerIds}
}

export function assertOwnsStripeCustomer(
  viewer: ViewerStripeCustomers,
  stripeCustomerId: string | null | undefined,
): asserts stripeCustomerId is string {
  if (!stripeCustomerId || !viewer.customerIds.has(stripeCustomerId)) {
    // Same answer for "not yours" and "does not exist": no oracle.
    throw new TRPCError({code: 'NOT_FOUND'})
  }
}

export function stripeIdOf(value: unknown): string | null {
  if (typeof value === 'string') return value
  if (value && typeof value === 'object' && 'id' in value) {
    const id = (value as {id: unknown}).id
    return typeof id === 'string' ? id : null
  }
  return null
}
