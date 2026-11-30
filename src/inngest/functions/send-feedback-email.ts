import {SEND_FEEDBACK_EMAIL_EVENT} from '@/inngest/events/send-feedback-email'
import {inngest} from '@/inngest/inngest.server'

export const sendFeedbackEmail = inngest.createFunction(
  {id: 'send-authenticated-feedback-email', name: 'Send Feedback Email'},
  {event: SEND_FEEDBACK_EMAIL_EVENT},
  async ({event, step}) => {
    const {body, subject, type, to, replyTo} = event.data

    const sendEmail = await step.run('send the email', async () => {
      // Feedback is user text, not a Liquid or Markdown template.
      const response = await fetch('https://api.postmarkapp.com/email', {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
          'X-Postmark-Server-Token': process.env.POSTMARK_API_KEY ?? '',
        },
        body: JSON.stringify({
          From: 'egghead Feedback <support@egghead.io>',
          To: to,
          ReplyTo: replyTo,
          Subject: subject,
          TextBody: body,
          MessageStream: type === 'broadcast' ? 'broadcast' : 'outbound',
        }),
      })
      if (!response.ok) {
        throw new Error(`Postmark feedback send failed (${response.status})`)
      }
      return response.json()
    })

    return {sendEmail}
  },
)
