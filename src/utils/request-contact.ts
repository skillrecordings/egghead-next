import axios from 'axios'
import {isValidCioId} from '@/utils/parse-server-cookie'

type RailsAnswer = {
  contact_id: string | null
  email: string
  /** Rails leaves it out until it's on the version that knows. */
  marketing?: 'subscribed' | 'opted_out' | 'blocked' | 'deleted'
}

/**
 * Customer.io sends our marketing emails to any profile without `unsubscribed`.
 * So whoever makes or changes a profile has to mark it if they `saidNo`.
 *
 * `railsKnows` is false when Rails didn't say, so asking again is no use.
 *
 * Without a `contactId` there must be no profile at all: we must never write to
 * them, or their account was deleted.
 */
export type Contact =
  | {contactId: string; saidNo: boolean; railsKnows: boolean}
  | {contactId: null; saidNo: true}

/**
 * Server only: whoever holds a contact's id can change its email settings.
 *
 * Rails limits how often one IP may ask. Our servers share IPs with other
 * people, so they pass a bot `token` to be told apart.
 */
export const requestContact = async (
  email: string,
  token?: string,
): Promise<Contact> => {
  const {contact_id, marketing} = await axios
    .post<RailsAnswer>(
      `${process.env.NEXT_PUBLIC_AUTH_DOMAIN}/api/v1/contacts`,
      {
        email,
        client_id: process.env.NEXT_PUBLIC_CLIENT_ID,
      },
      {
        timeout: 5000,
        ...(token && {headers: {Authorization: `Bearer ${token}`}}),
      },
    )
    .then(({data}) => data)
    .catch((error) => {
      // Only the status: the error itself holds the email and the token, and
      // Inngest keeps the errors of its steps.
      throw new Error(`Rails answered ${error?.response?.status ?? 'nothing'}`)
    })

  if (
    contact_id === null ||
    marketing === 'blocked' ||
    marketing === 'deleted'
  ) {
    return {contactId: null, saidNo: true}
  }
  if (!isValidCioId(contact_id)) throw new Error('Rails sent no contact id')

  // Everything but a yes is a no. A Rails that doesn't say is the only exception.
  return {
    contactId: contact_id,
    saidNo: marketing !== undefined && marketing !== 'subscribed',
    railsKnows: marketing !== undefined,
  }
}
