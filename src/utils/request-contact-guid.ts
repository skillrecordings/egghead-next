import axios from 'axios'

/**
 * Server only: whoever holds a contact's id can change its email settings.
 *
 * Rails limits how often one IP may ask. Our servers share IPs with other
 * people, so they pass a bot `token` to be told apart.
 */
export const requestContactGuid = (email: string, token?: string) => {
  return axios
    .post(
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
}
