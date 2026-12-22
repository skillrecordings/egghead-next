const axios = require('axios')

const cioAxios = axios.create({
  baseURL: `https://beta-api.customer.io/v1/api/`,
  timeout: 3000,
})

// Server-side only; the customer read here is never returned to the client.
// '' means the contact has no email yet, undefined that we couldn't tell.
export async function existingCioEmail(
  id: string,
): Promise<string | undefined> {
  try {
    const {data} = await cioAxios.get(
      `/customers/${encodeURIComponent(id)}/attributes`,
      {
        headers: {
          Authorization: `Bearer ${process.env.CUSTOMER_IO_APPLICATION_API_KEY}`,
        },
      },
    )
    const attributes = data?.customer?.attributes
    if (!attributes || typeof attributes !== 'object') return undefined
    const email = attributes.email ?? data.customer.email ?? ''
    return typeof email === 'string' ? email : undefined
  } catch (error: any) {
    // A brand-new contact has no Customer.io record yet.
    if (error?.response?.status === 404) return ''
    return undefined
  }
}
