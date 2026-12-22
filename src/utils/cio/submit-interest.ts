import axios from 'axios'

/**
 * For the email forms, when we don't know who the visitor is. The server finds
 * the contact, and tells the browser only whether it worked.
 */
export const submitInterest = (
  email: string,
  attributes: Record<string, string | number>,
) => axios.post('/api/cio/interest', {email, attributes}).then(() => undefined)
