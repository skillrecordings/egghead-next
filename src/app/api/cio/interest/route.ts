import {NextResponse, type NextRequest} from 'next/server'
import {ipAddress} from '@vercel/functions'
import {Ratelimit} from '@upstash/ratelimit'
import {kv} from '@vercel/kv'
import {z} from 'zod'
import {CUSTOMER_IO_INTEREST_EVENT} from '@/inngest/events/customer-io-interest'
import {inngest} from '@/inngest/inngest.server'
import {INTERESTED_IN_LIFETIME_SINCE} from '@/utils/cio/subscriber-attributes'
import {logEvent} from '@/utils/structured-log'

/**
 * Saves what a signed-out visitor asked for in one of our email forms.
 *
 * The contact id works like a password for a contact's email settings, and
 * anyone can type anyone's email here. So the id stays on the server: not in
 * the response, a header or a cookie.
 *
 * It only hands the answer to a job. So neither what we say nor how long it
 * takes depends on whose email it is.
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
const TOPIC_KEY = /^(?!unsubscribed)[a-z0-9][a-z0-9_-]{0,63}_interest$/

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

const perIp = new Ratelimit({
  redis: kv,
  limiter: Ratelimit.slidingWindow(10, '1 h'),
  analytics: false,
  prefix: 'egh-next-cio-interest-ratelimit',
})
// Caps a run from many IPs.
const everyone = new Ratelimit({
  redis: kv,
  limiter: Ratelimit.slidingWindow(200, '1 h'),
  analytics: false,
  prefix: 'egh-next-cio-interest-ratelimit-all',
})

// Only our own pages may post here, so another site can't make its visitors do it.
const fromOurPage = (req: NextRequest) => {
  const site = req.headers.get('sec-fetch-site')
  if (site) return site === 'same-origin'
  return req.headers.get('origin') === req.nextUrl.origin
}

const isJson = (req: NextRequest) =>
  req.headers.get('content-type')?.split(';')[0].trim().toLowerCase() ===
  'application/json'

const reject = (status: number, reason: string) => {
  logEvent('warn', 'cio_interest.rejected', {status, reason})
  return NextResponse.json({ok: false}, {status})
}

export async function POST(req: NextRequest) {
  if (!fromOurPage(req)) return reject(403, 'other_origin')
  if (!isJson(req)) return reject(415, 'not_json')

  const parsed = interestRequest.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return reject(400, 'invalid_payload')
  const {email, attributes} = parsed.data

  try {
    const ip = await perIp.limit(ipAddress(req) ?? 'unknown')
    if (!ip.success) return reject(429, 'rate_limit')
    const all = await everyone.limit('all')
    if (!all.success) return reject(429, 'rate_limit_all')
  } catch {
    // Take the signup anyway. Nothing else limits them then, because Rails
    // doesn't count what our own servers ask.
    logEvent('warn', 'cio_interest.rate_limit_unavailable', {})
  }

  // The job needs it to look up the contact.
  if (!process.env.EGGHEAD_SUPPORT_BOT_TOKEN)
    return reject(500, 'missing_token')

  try {
    await inngest.send({
      name: CUSTOMER_IO_INTEREST_EVENT,
      data: {email, attributes},
    })
  } catch {
    // Never log the error itself: it can hold the email.
    return reject(502, 'not_sent')
  }

  logEvent('info', 'cio_interest.sent', {keys: Object.keys(attributes)})
  return NextResponse.json({ok: true})
}
