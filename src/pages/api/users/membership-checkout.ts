import type {NextApiRequest, NextApiResponse} from 'next'
import axios from 'axios'
import {z} from 'zod'
import {getTokenFromCookieHeaders} from '@/utils/auth'
import {logEvent} from '@/utils/structured-log'
import {
  checkoutHost,
  checkoutMode,
  isPlan,
  type Plan,
} from '@/lib/individual-checkout'
import {membershipCheckoutRoute} from '@/lib/membership-checkout-route'

const selection = z
  .object({
    viewerId: z.number().int().positive().nullable(),
    plan: z.custom<Plan>(isPlan).nullable(),
  })
  .strict()

// egghead-io-nextjs does not automatically expose Vercel system variables.
// A preview also loads the production URL. Keep the exact request host and
// production-only checkout switch mandatory, and honor an explicit target.
function productionCheckout() {
  const target = process.env.VERCEL_ENV
  if (target !== undefined) return target === 'production'
  return (
    process.env.NODE_ENV === 'production' &&
    process.env.NEXT_PUBLIC_DEPLOYMENT_URL === 'https://egghead.io'
  )
}

export default async function membershipCheckout(
  req: NextApiRequest,
  res: NextApiResponse,
) {
  res.setHeader('Cache-Control', 'private, no-store')
  function inactive(reason: 'method' | 'host' | 'environment' | 'disabled') {
    logEvent('debug', 'checkout.route.skipped', {reason})
    return res.status(404).end()
  }
  if (req.method !== 'POST') return inactive('method')
  if (!productionCheckout()) return inactive('environment')
  const mode = checkoutMode()
  if (mode === 'off') return inactive('disabled')
  // On a staged production build, 'host' proves the first two settings
  // passed. Never read identity or account data from a deployment alias.
  if (!checkoutHost(req.headers.host ?? '')) return inactive('host')

  const input = selection.safeParse(req.body)
  if (!input.success) return res.status(400).end()
  const {viewerId} = input.data
  const plan = mode === '1' ? input.data.plan : null
  try {
    const {eggheadToken} = getTokenFromCookieHeaders(req.headers.cookie || '')
    const auth = req.headers.authorization
    const bearer = auth?.startsWith('Bearer ') ? auth.slice(7) : ''
    const token = eggheadToken || bearer
    if (
      (bearer && eggheadToken && bearer !== eggheadToken) ||
      Boolean(token) !== Boolean(viewerId)
    ) {
      logEvent('warn', 'checkout.route.skipped', {reason: 'session_changed'})
      return res.status(409).end()
    }
    if (viewerId === null) {
      const route = plan ? 'individual' : 'classic'
      logEvent('info', 'checkout.route.selected', {
        route,
        plan,
        signed_in: false,
      })
      return res.status(200).json({route})
    }
    const {data} = await axios.get<unknown>(
      `${process.env.NEXT_PUBLIC_AUTH_DOMAIN}/api/v1/users/current?minimal=true`,
      {
        headers: {Authorization: 'Bearer ' + token},
        timeout: 4500,
        maxRedirects: 0,
      },
    )
    const route = await membershipCheckoutRoute(data, viewerId, plan)
    logEvent('info', 'checkout.route.selected', {route, plan, signed_in: true})
    return res.status(200).json({route})
  } catch {
    // An unavailable read must never start a second checkout.
    logEvent('warn', 'checkout.route.unavailable', {reason: 'lookup_failed'})
    return res.status(503).end()
  }
}
