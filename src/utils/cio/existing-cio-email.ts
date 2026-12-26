import {cioProfile} from '@/utils/cio/cio-profile'

// Server-side only; the customer read here is never returned to the client.
// '' means the contact has no email yet, undefined that we couldn't tell.
export async function existingCioEmail(
  id: string,
): Promise<string | undefined> {
  try {
    const customer = await cioProfile(id)
    const attributes = customer?.attributes
    if (!attributes || typeof attributes !== 'object') return undefined
    const email = attributes.email ?? customer.email ?? ''
    return typeof email === 'string' ? email : undefined
  } catch (error: any) {
    // A brand-new contact has no Customer.io record yet.
    if (error?.response?.status === 404) return ''
    return undefined
  }
}
