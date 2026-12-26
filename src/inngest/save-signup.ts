import {NonRetriableError, type GetStepTools} from 'inngest'
import {RegionUS, TrackClient} from 'customerio-node'
import type {inngest} from '@/inngest/inngest.server'
import {requestContact} from '@/utils/request-contact'
import {logEvent} from '@/utils/structured-log'

type Attributes = Record<string, unknown>

type Signup = {
  email: string
  /** For the log. */
  form: 'newsletter' | 'interest'
  /** What to write for this contact, and to which profile: an id or an email. */
  plan: (contactId: string) => Promise<{
    profile: string
    attributes: Attributes
    /** Also when we can't tell. */
    maybeNew: boolean
  }>
}

/** For somebody who opted out. It never makes a profile that isn't there. */
const MARK = {unsubscribed: true, _update: true}

async function write(profile: string, attributes: Attributes) {
  const cio = new TrackClient(
    process.env.NEXT_PUBLIC_CUSTOMER_IO_SITE_ID!,
    process.env.CUSTOMER_IO_TRACK_API_BASIC!,
    {region: RegionUS},
  )
  try {
    await cio.identify(profile, attributes)
  } catch (error: any) {
    // Only the status, because Inngest keeps the errors of its steps.
    throw new Error(`Customer.io answered ${error?.statusCode ?? 'nothing'}`)
  }
}

/**
 * Saves what somebody typed into one of our forms to their Customer.io profile.
 *
 * Anyone can type anyone's email, so this never undoes an opt-out. It marks a
 * profile they already have too, because Customer.io's own pages can take the
 * mark away.
 */
export async function saveSignup(
  step: GetStepTools<typeof inngest>,
  {email, form, plan}: Signup,
) {
  const askRails = () =>
    requestContact(email, process.env.EGGHEAD_SUPPORT_BOT_TOKEN)

  // One step, so that every new try asks Rails again before it writes.
  const saved = await step
    .run('save_signup', async () => {
      const contact = await askRails()
      if (!contact.contactId) {
        // An earlier try can have made a profile without us hearing of it.
        await write(email, MARK)
        return {found: false, lookAgain: false}
      }

      const {profile, attributes, maybeNew} = await plan(contact.contactId)
      await write(profile, {
        ...attributes,
        ...(contact.saidNo && {unsubscribed: true}),
      })
      return {
        found: true,
        lookAgain: maybeNew && contact.railsKnows && !contact.saidNo,
      }
    })
    .catch(() => undefined)

  // They can have opted out in the meantime. Rails marks a profile that's
  // there, and this one maybe wasn't. A write that failed can have landed.
  if (!saved || saved.lookAgain) {
    await step.sleep('wait_for_the_profile', 5000)
    // One step too, so that no try marks somebody who has said yes since.
    await step.run('look_again', async () => {
      const {contactId, saidNo} = await askRails()
      if (!saidNo) return

      // Both, because we don't know which one has the profile.
      const marks = await Promise.allSettled(
        [contactId, email].map((profile) => profile && write(profile, MARK)),
      )
      for (const mark of marks) {
        if (mark.status === 'rejected') throw mark.reason
      }
    })
  }

  if (!saved) throw new NonRetriableError(`The ${form} signup was not saved`)
  logEvent('info', saved.found ? 'cio_signup.saved' : 'cio_signup.no_contact', {
    form,
  })
}
