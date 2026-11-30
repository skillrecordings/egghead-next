import type {NextRequest} from 'next/server'
import {Ratelimit} from '@upstash/ratelimit'
import {kv} from '@vercel/kv'
import {z} from 'zod'
import {ACCESS_TOKEN_KEY} from '@/config'
import {SEND_SLACK_MESSAGE_EVENT} from '@/inngest/events/send-slack-message'
import {SEND_FEEDBACK_EMAIL_EVENT} from '@/inngest/events/send-feedback-email'
import {inngest} from '@/inngest/inngest.server'
import {loadCurrentUser} from '@/lib/users'
import {logEvent} from '@/utils/structured-log'

const shortField = z
  .string()
  .trim()
  .min(1)
  .max(100)
  .regex(/^[^\r\n]+$/)
const feedbackRequest = z.object({
  feedback: z.object({
    site: z.literal('egghead-next'),
    category: shortField,
    emotion: shortField,
    url: z
      .string()
      .trim()
      .max(2048)
      .refine((value) => {
        try {
          const url = new URL(value)
          return (
            url.protocol === 'https:' &&
            url.origin === 'https://egghead.io' &&
            !url.username &&
            !url.password
          )
        } catch {
          return false
        }
      }),
    comment: z.string().max(5000),
  }),
})
const feedbackViewer = z.object({
  id: z.union([z.number().int(), z.string().min(1)]),
  email: z.string().email().max(254),
})
const ratelimit = new Ratelimit({
  redis: kv,
  limiter: Ratelimit.slidingWindow(5, '1 h'),
  analytics: false,
  prefix: 'egh-next-feedback-ratelimit',
})

const escapeSlack = (text: string) =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

function slackSections(text: string) {
  // Slack caps sections at 3,000 characters; escaping can expand each by 5x.
  return (text.match(/[\s\S]{1,600}/gu) ?? []).map((part) => ({
    type: 'section' as const,
    text: {type: 'plain_text' as const, text: escapeSlack(part)},
  }))
}

function rejectFeedback(status: number, message: string, reason: string) {
  logEvent('info', 'feedback.rejected', {status, reason})
  return new Response(message, {status})
}

export async function POST(req: NextRequest) {
  const authorization = req.headers.get('authorization')
  const token = authorization
    ? /^Bearer\s+(\S+)$/i.exec(authorization)?.[1]
    : req.cookies.get(ACCESS_TOKEN_KEY)?.value
  if (!token) return rejectFeedback(401, 'Unauthorized', 'missing_token')

  const currentUser: unknown = await loadCurrentUser(token).catch(() => null)
  const viewer = feedbackViewer.safeParse(currentUser)
  if (!viewer.success) return rejectFeedback(401, 'Unauthorized', 'no_viewer')
  const {id, email} = viewer.data

  const payload: unknown = await req.json().catch(() => null)
  const parsed = feedbackRequest.safeParse(payload)
  if (!parsed.success)
    return rejectFeedback(400, 'Invalid feedback', 'invalid_payload')
  const {site, category, emotion, url, comment} = parsed.data.feedback

  // Auth remains mandatory if KV is down or not configured locally.
  try {
    const result = await ratelimit.limit(String(id))
    if (!result.success) {
      return rejectFeedback(429, 'Too many feedback submissions', 'rate_limit')
    }
    if (result.reason === 'timeout') {
      logEvent('warn', 'feedback.rate_limit_unavailable', {reason: 'timeout'})
    }
  } catch {
    logEvent('warn', 'feedback.rate_limit_unavailable', {reason: 'kv_error'})
  }

  await inngest.send({
    name: SEND_SLACK_MESSAGE_EVENT,
    data: {
      messageType: 'feedback',
      message: `*${escapeSlack(
        `[${site}] ${emotion} ${category} feedback was sent by ${email}`,
      )}*`,
      attachments: [
        {
          color: '#2EB67D',
          blocks: [...slackSections(url), ...slackSections(comment)],
        },
      ],
    },
  })

  await inngest.send({
    name: SEND_FEEDBACK_EMAIL_EVENT,
    data: {
      body: `site: ${site}\n\n${emotion} ${comment}\n\n${url}`,
      subject: `Feedback about ${site} from ${email}`,
      type: 'transactional',
      to: 'support@egghead.io',
      replyTo: email,
    },
  })

  logEvent('info', 'feedback.sent', {status: 200})
  return new Response('feedback sent', {status: 200})
}
