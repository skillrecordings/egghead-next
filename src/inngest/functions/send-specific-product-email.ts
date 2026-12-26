import SpecificProductEmail from '@/emails/specific-product-email'
import {
  SPECIFIC_PRODUCT_PURCHASE_EVENT,
  SpecificProductPurchaseEventSchema,
} from '@/inngest/events/specific-product-purchase'
import {inngest} from '@/inngest/inngest.server'
import {assertEmailTaken} from '@/inngest/utils/email-taken'
import {isDoneBefore, rememberDone} from '@/inngest/utils/order-done'
import {alertWorkshopPurchase} from '@/inngest/utils/workshop-order'
import {sendAnEmail} from '@/utils/send-an-email'
import {format} from 'date-fns'
import {NonRetriableError} from 'inngest'

export const sendSpecificProductEmail = inngest.createFunction(
  {
    id: `send-specific-product-email`,
    name: 'Send Specific Product Email',
    onFailure: async ({event}) =>
      alertWorkshopPurchase('email_failed', event.data.event.data),
  },
  {
    event: SPECIFIC_PRODUCT_PURCHASE_EVENT,
  },
  async ({event, step}) => {
    if (await isDoneBefore('workshop-email', event, step))
      return {success: true, doneBefore: true}

    // Validate the event data against our schema
    const validatedData = await step.run('validate event data', async () => {
      try {
        return SpecificProductPurchaseEventSchema.parse(event.data)
      } catch (error) {
        throw new NonRetriableError(`Invalid event data: ${error}`)
      }
    })

    const {
      customerEmail,
      customerName,
      productId,
      productName,
      stripeChargeIdentifier,
    } = validatedData

    if (!customerEmail) {
      throw new NonRetriableError(
        'Customer email is required to send the email',
      )
    }

    // Format the current date for the email
    const purchaseDate = format(new Date(), 'MMMM dd, yyyy')

    // Customize the email body based on your needs
    const emailBody = `
You will get an invite to the calendar event shortly. 

We will share the recording after the event and follow up with a summary of all the steps/questions/answers from the transcript.
`

    const sendEmail = await step.run(
      'send the specific product email',
      async () => {
        const answer = await sendAnEmail({
          Component: SpecificProductEmail,
          componentProps: {
            customerName,
            customerEmail,
            productId,
            productName,
            purchaseDate,
            stripeChargeIdentifier,
            body: emailBody,
            preview: 'Thank you for your purchase!',
            messageType: 'transactional',
          },
          Subject: 'Thank you for your purchase!',
          To: customerEmail,
          ReplyTo: 'support@egghead.io',
          type: 'transactional',
          From: 'egghead Support <support@egghead.io>',
        })
        assertEmailTaken(answer)
        return answer
      },
    )

    await rememberDone('workshop-email', event, step)

    // Log the email sending result for monitoring
    console.log(`Email sent for product ${productId}`)

    return {
      success: true,
      emailSent: sendEmail,
      customerEmail,
      productId,
    }
  },
)
