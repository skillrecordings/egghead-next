import {router, baseProcedure} from '../trpc'
import {z} from 'zod'
import {inngest} from '@/inngest/inngest.server'
import {CUSTOMER_IO_IDENTIFY_EVENT} from '@/inngest/events/identify-customer-io'
import {allowedInterests} from '@/lib/anonymous-input-limits'
import {logEvent} from '@/utils/structured-log'

export const customerIORouter = router({
  identify: baseProcedure
    .input(
      z.object({
        email: z.string().email('Invalid email format'),
        id: z.string().optional(),
        selectedInterests: z.record(z.number().optional()),
      }),
    )
    .mutation(async ({input, ctx}) => {
      const {email, selectedInterests} = input

      // Only the signup forms' own keys; drop anything else.
      const {allowed: filteredSelectedInterests, dropped} =
        allowedInterests(selectedInterests)
      if (dropped.length > 0) {
        logEvent('warn', 'customer_io.identify.dropped_interest_keys', {
          dropped_count: dropped.length,
          has_token: Boolean(ctx?.userToken),
        })
      }

      // The Inngest function needs it to look up the contact.
      if (!process.env.EGGHEAD_SUPPORT_BOT_TOKEN) {
        throw new Error('Signups are not configured')
      }

      await inngest.send({
        name: CUSTOMER_IO_IDENTIFY_EVENT,
        data: {
          email,
          selectedInterests: filteredSelectedInterests as {[k: string]: number},
        },
      })

      return {
        email,
        selectedInterests: filteredSelectedInterests,
      }
    }),
})
