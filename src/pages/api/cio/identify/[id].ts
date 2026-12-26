import {NextApiRequest, NextApiResponse} from 'next'
import {withPagesApiLogging} from '@/lib/logging'
import getTracer from '@/utils/honeycomb-tracer'
import {setupHttpTracing} from '@/utils/tracing-js/dist/src'
import {CIO_IDENTIFIER_KEY} from '@/config'
import {ENCODED_CUSTOMER_IO_TRACKING_API_CREDENTIALS} from '@/lib/customer-io'
import {listOfField} from '@/lib/unsubscribe-lists'
import {inngest} from '@/inngest/inngest.server'
import {SEND_SLACK_MESSAGE_EVENT} from '@/inngest/events/send-slack-message'
import {existingCioEmail} from '@/utils/cio/existing-cio-email'
import {
  getsNoEmail,
  isNewsletterTopic,
  topicAttributes,
  topicsToSwitchOff,
} from '@/utils/cio/newsletter-topics'
import {reportCioApiError} from '@/utils/cio/report-cio-api-error'
import {INTERESTED_IN_LIFETIME_SINCE} from '@/utils/cio/subscriber-attributes'
import {
  getTokenFromCookieHeaders,
  isValidCioId,
} from '@/utils/parse-server-cookie'
import {logEvent} from '@/utils/structured-log'

const serverCookie = require('cookie')
const axios = require('axios')

const tracer = getTracer('cio-identify-api')

const RAILS_TIMEOUT_MS = 5000

const eggAxios = axios.create({
  baseURL: process.env.NEXT_PUBLIC_AUTH_DOMAIN,
  timeout: RAILS_TIMEOUT_MS,
})

const MAX_STRING_LENGTH = 500
const MAX_LEARNER_SCORE = 100000

type AttributeValue = string | number | boolean
type AttributeRule = (value: unknown) => value is AttributeValue

const isScalar: AttributeRule = (value): value is AttributeValue =>
  typeof value === 'boolean' ||
  (typeof value === 'number' && Number.isFinite(value)) ||
  (typeof value === 'string' && value.length <= MAX_STRING_LENGTH)

const isBoolean: AttributeRule = (value): value is boolean =>
  typeof value === 'boolean'

const isTrue: AttributeRule = (value): value is true => value === true

const isString = (value: unknown): value is string =>
  typeof value === 'string' && value.length <= MAX_STRING_LENGTH

const isTimestamp: AttributeRule = (value): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= 0

const isLearnerScore: AttributeRule = (value): value is number =>
  typeof value === 'number' &&
  Number.isFinite(value) &&
  value >= 0 &&
  value <= MAX_LEARNER_SCORE

const isEmail: AttributeRule = (value): value is string =>
  isString(value) && /^[^\s@]+@[^\s@]+$/.test(value)

// Every key a client in this repo sends through cioIdentify (use-cio.tsx).
// Surveys write through the browser SDK (utils/cio/cio-identify.ts), not here.
const EXACT_ATTRIBUTES: Record<string, AttributeRule> = {
  email: isEmail,
  // unsubscribed.tsx. Never false: only the subscribe button in our own emails
  // takes it back, and Rails tells Customer.io.
  unsubscribed: isTrue,
  theme_preference: isString, // footer.tsx, app-footer.tsx
  learner_score: isLearnerScore, // feedback-input, lessons/overlays.tsx
  [INTERESTED_IN_LIFETIME_SINCE]: isTimestamp, // pricing/lifetime/upcoming-sale.tsx
  career_chat: isScalar, // pages/level-up/email-entry-form.tsx
  online_presence: isScalar, // pages/own-your-online-presence/email-entry-form.tsx
  // customer-io/email-entry-form.tsx `campaignAttribute` values:
  portfolio_foundations: isScalar, // pages/developer-portfolio-foundations/index.mdx
  project_club: isScalar, // pages/clubs/portfolio-project.mdx
}

// Keys built from a topic name.
const PATTERN_ATTRIBUTES: [RegExp, AttributeRule][] = [
  [/^[a-z0-9][a-z0-9_-]{0,63}_interest$/, isString], // mdx/topic-interest-form.tsx
]

function ruleFor(key: string): AttributeRule | undefined {
  if (Object.prototype.hasOwnProperty.call(EXACT_ATTRIBUTES, key)) {
    return EXACT_ATTRIBUTES[key]
  }
  if (listOfField(key)) return isBoolean // unsubscribed/confirmed
  return PATTERN_ATTRIBUTES.find(([pattern]) => pattern.test(key))?.[1]
}

function sanitizeAttributes(body: unknown) {
  const attributes: Record<string, AttributeValue> = {}
  const dropped: string[] = []
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return {attributes, dropped}
  }
  for (const [key, value] of Object.entries(body)) {
    const rule = ruleFor(key)
    if (rule && rule(value)) {
      attributes[key] = value
    } else {
      // Key names only; never log values (they can be emails).
      dropped.push(key.slice(0, 80))
    }
  }
  return {attributes, dropped}
}

async function tokenOwnsContact(req: NextApiRequest, id: string) {
  const {eggheadToken} = getTokenFromCookieHeaders(req.headers.cookie || '')
  if (!eggheadToken) return false
  try {
    const {data: current} = await eggAxios.get(
      `/api/v1/users/current?minimal=true`,
      {headers: {authorization: `Bearer ${eggheadToken}`}},
    )
    return Boolean(current?.contact_id) && current.contact_id === id
  } catch {
    return false
  }
}

const isUnsubscribeKey = (key: string) =>
  key === 'unsubscribed' || key.startsWith('unsubscribed_from_')

// Anyone can call identify with any id, so an email only lands if the caller
// owns the contact, or it fills an empty email, or it matches the existing one.
async function emailAllowed(
  ownsContact: () => Promise<boolean>,
  id: string,
  email: string,
): Promise<{allowed: boolean; reason: string}> {
  if (await ownsContact()) return {allowed: true, reason: 'token'}
  const existing = await existingCioEmail(id)
  if (existing === undefined) return {allowed: false, reason: 'lookup_failed'}
  if (existing === '') return {allowed: true, reason: 'empty'}
  if (existing.toLowerCase() === email.toLowerCase()) {
    return {allowed: true, reason: 'same'}
  }
  return {allowed: false, reason: 'differs'}
}

const cioIdentify = async (req: NextApiRequest, res: NextApiResponse) => {
  setupHttpTracing({name: cioIdentify.name, tracer, req, res})

  if (req.method === 'POST') {
    try {
      const {id} = req.query

      // The id comes straight from the URL; anything malformed is a no-op.
      if (!isValidCioId(id)) {
        logEvent('warn', 'cio_identify_skip', {reason: 'invalid_id'})
        res.status(200).end()
        return
      }

      if (!process.env.CUSTOMER_IO_APPLICATION_API_KEY)
        throw new Error('No CIO Secret Key Found')

      // Only for somebody who switches a list back on: see below.
      const {newsletter_topics: topicsBack, ...body}: Record<string, unknown> =
        typeof req.body === 'object' && req.body ? req.body : {}
      const {attributes, dropped} = sanitizeAttributes(body)

      if (dropped.length > 0) {
        logEvent('warn', 'cio_identify_attributes_dropped', {
          cio_id: id,
          dropped_keys: dropped,
        })
      }

      let owns: Promise<boolean> | undefined
      const ownsContact = () => (owns ??= tokenOwnsContact(req, id))

      // Anyone with an email link may opt out, but only the logged-in owner
      // may opt back in; otherwise anyone who knows an id could re-subscribe
      // someone who unsubscribed.
      const resubscribeKeys = Object.keys(attributes).filter(
        (key) => isUnsubscribeKey(key) && attributes[key] === false,
      )
      if (resubscribeKeys.length > 0 && !(await ownsContact())) {
        for (const key of resubscribeKeys) delete attributes[key]
        logEvent('warn', 'cio_identify_resubscribe_rejected', {
          cio_id: id,
          keys: resubscribeKeys,
        })
      }

      // Then we'd say that our mails are back on, and none would come. We don't
      // switch email on here: /confirmed gets here without a click.
      const emailOff =
        resubscribeKeys.some((key) => key in attributes) &&
        (await getsNoEmail(id))
      if (emailOff) for (const key of resubscribeKeys) delete attributes[key]

      if (typeof attributes.email === 'string') {
        const {allowed, reason} = await emailAllowed(
          ownsContact,
          id,
          attributes.email,
        )
        if (!allowed) {
          delete attributes.email
          logEvent('warn', 'cio_identify_email_rejected', {cio_id: id, reason})
        }
      }

      // Which topics a list stands for is ours to say, never the browser's.
      const newsletters = Object.keys(attributes)
        .map(listOfField)
        .find((list) => list?.leaves === 'newsletters')
      const leaving = newsletters && attributes[newsletters.field] === true
      let topics: Record<string, boolean> = {}
      let wasOn: string[] | undefined
      if (newsletters && leaving) {
        const [found, isOwner] = await Promise.all([
          topicsToSwitchOff(id),
          ownsContact(),
        ])
        topics = topicAttributes(found.switchOff, false)
        // What somebody gets from us is only for themselves to know.
        if (isOwner) wasOn = found.wasOn
      } else if (newsletters && Array.isArray(topicsBack)) {
        // Only the owner gets here: anybody else's list was dropped above.
        topics = topicAttributes(topicsBack.filter(isNewsletterTopic), true)
      }

      const headers = {
        'content-type': 'application/json',
        Authorization: `Basic ${ENCODED_CUSTOMER_IO_TRACKING_API_CREDENTIALS}`,
      }

      const saved = await axios
        .put(
          `https://track.customer.io/api/v1/customers/${encodeURIComponent(
            id,
          )}`,
          {...attributes, ...topics, _update: true},
          {headers},
        )
        .then(
          () => true,
          () => false,
        )

      // /unsubscribed and /confirmed tell people it worked, so they have to know
      // when it didn't.
      const notSaved = Object.keys(body).filter(
        (key) =>
          isUnsubscribeKey(key) &&
          typeof body[key] === 'boolean' &&
          (!saved || !(key in attributes)),
      )
      if (notSaved.length > 0) {
        const reason = !saved
          ? 'write_failed'
          : emailOff
          ? 'email_off'
          : 'not_allowed'
        logEvent(
          reason === 'email_off' ? 'warn' : 'error',
          notSaved.some((key) => body[key])
            ? 'cio_identify_opt_out_not_saved'
            : 'cio_identify_opt_in_not_saved',
          {reason},
        )
        res.status(502).end()
        return
      }

      if (newsletters && Object.keys(topics).length > 0) {
        logEvent('info', 'cio_identify_newsletters_switched', {
          list: newsletters.name,
          on: !leaving,
          signed_in: await ownsContact(),
        })
      }

      const cioCookie = serverCookie.serialize(CIO_IDENTIFIER_KEY, id, {
        secure: process.env.NODE_ENV === 'production',
        path: '/',
        maxAge: 31556952,
      })

      res.setHeader('Set-Cookie', cioCookie)
      // Write-only: never read the customer back. Anyone can call this with
      // any id (email links identify visitors without a login), so returning
      // attributes here would leak them.
      res.status(200).json(wasOn ? {id, newsletter_topics: wasOn} : {id})
    } catch (error: any) {
      if (error.response?.status !== 404) {
        await reportCioApiError(error)
      }

      res.status(200).end()
    }
  } else {
    logEvent('warn', 'cio_identify_skip', {reason: 'non_post'})
    res.status(404).end()
  }
}

export default withPagesApiLogging(cioIdentify)
