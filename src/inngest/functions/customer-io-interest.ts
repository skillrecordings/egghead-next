import {inngest} from '../inngest.server'
import {CUSTOMER_IO_INTEREST_EVENT} from '../events/customer-io-interest'
import {saveSignup} from '../save-signup'
import {existingCioEmail} from '@/utils/cio/existing-cio-email'

export const customerIoInterest = inngest.createFunction(
  {id: 'customer-io-interest', name: 'Customer IO Interest Form'},
  {event: CUSTOMER_IO_INTEREST_EVENT},
  async ({event, step}) => {
    const {email, attributes} = event.data

    await saveSignup(step, {
      email,
      form: 'interest',
      plan: async (contactId) => {
        // Creates the person if Customer.io doesn't know them, so that their answer isn't lost.
        // Fills in the email only when we know there isn't one: never on a failed or odd lookup.
        const existingEmail = await existingCioEmail(contactId)
        return {
          profile: contactId,
          maybeNew: !existingEmail,
          attributes: {...attributes, ...(existingEmail === '' && {email})},
        }
      },
    })
  },
)
