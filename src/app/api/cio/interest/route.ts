import {NextResponse, type NextRequest} from 'next/server'
import axios from 'axios'
import {Ratelimit} from '@upstash/ratelimit'
import {kv} from '@vercel/kv'
import {z} from 'zod'
import {ENCODED_CUSTOMER_IO_TRACKING_API_CREDENTIALS} from '@/lib/customer-io'
import {existingCioEmail} from '@/utils/cio/existing-cio-email'
import {INTERESTED_IN_LIFETIME_SINCE} from '@/utils/cio/subscriber-attributes'
import {isValidCioId} from '@/utils/parse-server-cookie'
import {requestContactGuid} from '@/utils/request-contact-guid'
import {logEvent} from '@/utils/structured-log'

/**
 * Saves what a signed-out visitor asked for in one of our email forms.
 *
 * The contact id works like a password for a contact's email settings, and
 * anyone can type anyone's email here. So the id stays on the server: not in
 * the response, a header or a cookie.
 */

const answer = z.string().trim().min(1).max(200)

// Only what the forms ask. `unsubscribed` must never be on this list.
const formAnswers = z
  .object({
    career_chat: answer, // pages/level-up
    online_presence: answer, // pages/own-your-online-presence
    portfolio_foundations: answer, // pages/developer-portfolio-foundations
    project_club: answer, // pages/clubs/portfolio-project
    [INTERESTED_IN_LIFETIME_SINCE]: z.number().int().nonnegative(), // pricing/lifetime
  })
  .partial()
  .strict()

// mdx/topic-interest-form.tsx: `<topic>_interest`, holding the page's slug
const TOPIC_KEY = /^[a-z0-9][a-z0-9_-]{0,63}_interest$/

const interestRequest = z.object({
  email: z.string().trim().email().max(254),
  attributes: z
    .record(z.unknown())
    .transform((attributes, ctx) => {
      const topics: Record<string, string> = {}
      const rest: Record<string, unknown> = {}
      for (const [key, value] of Object.entries(attributes)) {
        const topic = TOPIC_KEY.test(key) ? answer.safeParse(value) : null
        if (topic?.success) topics[key] = topic.data
        else rest[key] = value
      }
      const answers = formAnswers.safeParse(rest)
      if (!answers.success) {
        ctx.addIssue({code: 'custom', message: 'Unknown form answer'})
        return z.NEVER
      }
      return {...topics, ...answers.data}
    })
    .refine((attributes) => Object.keys(attributes).length === 1),
})

const ratelimit = new Ratelimit({
  redis: kv,
  limiter: Ratelimit.slidingWindow(10, '1 h'),
  analytics: false,
  prefix: 'egh-next-cio-interest-ratelimit',
})

const TIMEOUT_MS = 5000

const reject = (status: number, reason: string) => {
  logEvent('warn', 'cio_interest.rejected', {status, reason})
  return NextResponse.json({ok: false}, {status})
}

export async function POST(req: NextRequest) {
  const parsed = interestRequest.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return reject(400, 'invalid_payload')
  const {email, attributes} = parsed.data

  const ip =
    req.headers.get('x-real-ip') ??
    req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ??
    'unknown'
  try {
    const {success} = await ratelimit.limit(ip)
    if (!success) return reject(429, 'rate_limit')
  } catch {
    // Take the signup anyway. Rails has its own limit per email.
    logEvent('warn', 'cio_interest.rate_limit_unavailable', {})
  }

  const token = process.env.EGGHEAD_SUPPORT_BOT_TOKEN
  if (!token) return reject(500, 'missing_token')

  try {
    const {contact_id} = await requestContactGuid(email, token)
    if (!isValidCioId(contact_id)) return reject(502, 'no_contact')

    // Fill in a new contact's email, but never change one that's already set.
    const isNew = (await existingCioEmail(contact_id)) === ''

    await axios.put(
      `https://track.customer.io/api/v1/customers/${encodeURIComponent(
        contact_id,
      )}`,
      isNew ? {...attributes, email} : attributes,
      {
        headers: {
          'content-type': 'application/json',
          Authorization: `Basic ${ENCODED_CUSTOMER_IO_TRACKING_API_CREDENTIALS}`,
        },
        timeout: TIMEOUT_MS,
      },
    )
  } catch (error: any) {
    // Never log the error itself: it can hold the email, the id and the token.
    return reject(502, `upstream_${error?.response?.status ?? 'unreachable'}`)
  }

  logEvent('info', 'cio_interest.saved', {keys: Object.keys(attributes)})
  return NextResponse.json({ok: true})
}
