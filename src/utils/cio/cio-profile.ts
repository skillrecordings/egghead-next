const axios = require('axios')

const cioAxios = axios.create({
  baseURL: `https://beta-api.customer.io/v1/api/`,
  timeout: 3000,
})

export type CioProfile = {
  email?: unknown
  unsubscribed?: unknown
  attributes?: Record<string, unknown>
}

/** Server only: never send any of it to the browser. */
export async function cioProfile(id: string): Promise<CioProfile | undefined> {
  const {data} = await cioAxios.get(
    `/customers/${encodeURIComponent(id)}/attributes`,
    {
      headers: {
        Authorization: `Bearer ${process.env.CUSTOMER_IO_APPLICATION_API_KEY}`,
      },
    },
  )
  return data?.customer
}
