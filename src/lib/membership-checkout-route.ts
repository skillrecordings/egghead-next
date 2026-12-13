import {z} from 'zod'
import type {RowDataPacket} from 'mysql2/promise'
import emailIsValid from '@/utils/email-is-valid'
import {getPool} from './db'
import type {CheckoutRoute, Plan} from './individual-checkout'

// Rails accepts international addresses that the new checkout cannot use.
// Check their existing and pending purchases before choosing the old form.
const individualEmail = z.string().email()
const viewerSchema = z.object({
  id: z.number().int().positive(),
  email: z.string().refine(emailIsValid),
  is_pro: z.boolean(),
  is_instructor: z.boolean(),
  is_verified: z.boolean(),
  subscription: z.object({}).nullish(),
  accounts: z.array(
    z.object({
      stripe_customer_id: z.string().nullish(),
      subscriptions: z.array(z.unknown()),
    }),
  ),
  memberships: z.array(z.unknown()).optional(),
})

// This only chooses where to continue. Access, ownership and the amount
// are verified again at checkout. No identity comes from an email form.
// The extra binary comparison preserves exact IDs across the two collations.
const membershipSQL = `
  SELECT
    u.emailVerified IS NOT NULL AND LOWER(u.email) = LOWER(?) AS eligible,
    EXISTS (
      SELECT 1 FROM egghead_MerchantCustomer c
        JOIN egghead_MerchantSubscription ms
          ON ms.merchantCustomerId = c.id COLLATE utf8mb4_unicode_ci
         AND ms.merchantCustomerId = CAST(c.id AS BINARY)
        JOIN egghead_Subscription s ON s.merchantSubscriptionId = ms.id
       WHERE c.userId = u.id AND s.status NOT IN ('canceled', 'incomplete_expired')
    ) AS ownsPlan,
    EXISTS (
      SELECT 1 FROM egghead_Entitlement e
       WHERE e.userId = u.id AND e.sourceType = 'stripe_subscription'
         AND e.entitlementType = 'egghead_all_access_subscription'
         AND e.deletedAt IS NULL
         AND (e.expiresAt IS NULL OR e.expiresAt > CURRENT_TIMESTAMP(3))
    ) AS hasSeat,
    EXISTS (
      SELECT 1 FROM egghead_OrganizationMembership m
        JOIN egghead_Organization o ON o.id = m.organizationId
       WHERE m.userId = u.id AND o.name = CONCAT('egghead-personal:', u.id)
         AND COALESCE(
           JSON_UNQUOTE(JSON_EXTRACT(o.fields, '$.stripeSubscriptionCheckout.sessionExpiresAt')),
           JSON_UNQUOTE(JSON_EXTRACT(o.fields, '$.stripeSubscriptionCheckout.pendingUntil'))
         ) > UNIX_TIMESTAMP()
    ) AS pending
  FROM egghead_User u WHERE u.legacyRailsUserId = ?
  LIMIT 1
`

const bit = z.union([z.literal(0), z.literal(1)])
const statusSchema = z.object({
  eligible: bit,
  ownsPlan: bit,
  hasSeat: bit,
  pending: bit,
})

export async function membershipCheckoutRoute(
  currentUser: unknown,
  expectedViewer: number,
  plan: Plan | null,
): Promise<CheckoutRoute> {
  const viewer = viewerSchema.parse(currentUser)
  if (viewer.id !== expectedViewer) throw new Error('Viewer changed')
  if (viewer.is_pro || viewer.is_instructor) return 'covered'

  const [rows] = await getPool().execute<RowDataPacket[]>(
    {sql: membershipSQL, timeout: 3500},
    [viewer.email, String(viewer.id)],
  )
  if (!rows.length) return 'classic'
  const status = statusSchema.parse(rows[0])
  if (status.ownsPlan || status.hasSeat) return 'profile'
  if (status.pending) return 'pending'
  if (
    !plan ||
    !status.eligible ||
    !individualEmail.safeParse(viewer.email).success ||
    !viewer.is_verified ||
    viewer.subscription ||
    viewer.memberships?.length ||
    viewer.accounts.some(
      (account) => account.stripe_customer_id || account.subscriptions.length,
    )
  ) {
    return 'classic'
  }
  return 'individual'
}
