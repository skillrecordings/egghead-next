import {inngest} from '@/inngest/inngest.server'
import {SEND_SLACK_MESSAGE_EVENT} from '@/inngest/events/send-slack-message'
import {postFeedbackToSlack} from '@/lib/slack'

export const sendSlackMessage = inngest.createFunction(
  {id: `send-slack-message`, name: 'Send Slack Message'},
  {event: SEND_SLACK_MESSAGE_EVENT},
  async ({event}) => {
    const {messageType, message, attachments} = event.data

    let channel = ''

    if (messageType === 'feedback') {
      channel = process.env.SLACK_EGGHEAD_FEEDBACK_CHANNEL_WEBHOOK ?? ''

      try {
        await postFeedbackToSlack({
          webhookUrl: channel,
          username: 'Eggo',
          text: message,
          attachments,
        })
      } catch (error) {
        console.error('Error sending slack message', error)
      }
    } else if (messageType === 'error') {
      channel = process.env.SLACK_EGGHEAD_MONITORING_CHANNEL_WEBHOOK ?? ''

      try {
        await postFeedbackToSlack({
          webhookUrl: channel,
          username: 'Eggo',
          text: message,
          attachments,
        })
      } catch (error) {
        console.error('Error sending slack message', error)
      }
    } else {
      throw new Error('invalid message type')
    }

    return new Response('slack message sent', {status: 200})
  },
)
