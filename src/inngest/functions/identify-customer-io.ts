import {inngest} from '../inngest.server'
import {CUSTOMER_IO_IDENTIFY_EVENT} from '../events/identify-customer-io'
import {saveSignup} from '../save-signup'
import {getAttributes} from '@/lib/customer-io'
import emailIsValid from '@/utils/email-is-valid'

export const identifyCustomerIo = inngest.createFunction(
  {id: 'identify-customer-io-user', name: 'Identify Customer IO User'},
  {event: CUSTOMER_IO_IDENTIFY_EVENT},
  async ({event, step}) => {
    const {email, selectedInterests} = event.data

    if (!email || !emailIsValid(email)) return null
    if (!process.env.EGGHEAD_SUPPORT_BOT_TOKEN) return null

    await saveSignup(step, {
      email,
      form: 'newsletter',
      plan: async (contactId) => {
        const date = Math.floor(Date.now() * 0.001)
        const customer = await getAttributes(contactId)

        if (!customer) {
          return {
            profile: email,
            maybeNew: true,
            attributes: {
              email,
              id: contactId,
              ...selectedInterests,
              pro: false,
              created_at: date,
              signed_up_for_newsletter: date,
            },
          }
        }

        // Only what they don't have yet.
        const answers = {signed_up_for_newsletter: date, ...selectedInterests}
        return {
          profile: contactId,
          maybeNew: false,
          attributes: Object.fromEntries(
            Object.entries(answers).filter(
              ([key]) => !customer.attributes[key],
            ),
          ),
        }
      },
    })
  },
)
