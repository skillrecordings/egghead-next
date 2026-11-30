import {z} from 'zod'

// Do not consume legacy events with unverified reply-to addresses.
export const SEND_FEEDBACK_EMAIL_EVENT = 'email/feedback.authenticated'

export type FeedbackEmail = {
  name: typeof SEND_FEEDBACK_EMAIL_EVENT
  data: FeedbackEmailEvent
}

export const Email = z.object({
  body: z.string(),
  subject: z.string(),
  type: z.enum(['transactional', 'broadcast']),
  to: z.string(),
  replyTo: z.string().email().max(254),
})

export type FeedbackEmailEvent = z.infer<typeof Email>
