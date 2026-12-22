import axios from 'axios'

/**
 * Rails limits how often one IP may ask. Our servers share IPs with other
 * people, so they pass a bot `token` to be told apart. Browsers don't have one.
 */
export const requestContactGuid = (email: string, token?: string) => {
  return axios
    .post(
      `${process.env.NEXT_PUBLIC_AUTH_DOMAIN}/api/v1/contacts`,
      {
        email,
        client_id: process.env.NEXT_PUBLIC_CLIENT_ID,
      },
      token ? {headers: {Authorization: `Bearer ${token}`}} : undefined,
    )
    .then(({data}) => data)
}
