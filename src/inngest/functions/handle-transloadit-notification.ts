import {inngest} from '@/inngest/inngest.server'
import {RECEIVED_TRANSLOADIT_NOTIFICATION_EVENT} from '@/inngest/events/received-transloadit-notification'
import {VERIFIED_TRANSLOADIT_NOTIFICATION_EVENT} from '@/inngest/events/verified-transloadit-notification'
import {verifyTransloaditSignature} from '@/app/api/webhooks/transloadit/verify-signature'
import {logEvent} from '@/utils/structured-log'

export const handleTransloaditNotification = inngest.createFunction(
  {
    id: 'handle-transloadit-notification',
    name: 'Handle Transloadit Notification',
  },
  {event: RECEIVED_TRANSLOADIT_NOTIFICATION_EVENT},
  async ({event, step}) => {
    const isValid = await step.run('verify-transloadit-notification', () =>
      verifyTransloaditSignature(
        event.data?.transloadit,
        event.data?.signature,
        process.env.TRANSLOADIT_SECRET,
      ),
    )

    if (!isValid) {
      logEvent('warn', 'transloadit.notification_rejected', {
        reason: 'verification_failed',
      })
      return
    }

    await step.sendEvent('send-verified-transloadit-notification-event', {
      name: VERIFIED_TRANSLOADIT_NOTIFICATION_EVENT,
      data: event.data,
    })
  },
)
