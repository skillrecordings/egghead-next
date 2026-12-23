import {logEvent} from '@/utils/structured-log'

const CIO_BASE_URL = `https://beta-api.customer.io/v1/api/`

type CIOCustomer = {
  attributes: {
    react_score: number
  }
}

// The shape of every contact guid in Rails: `co_`, then 13 or 20 characters.
// Anything else could steer the request (for example
// `<email>/attributes?id_type=email`, a lookup by someone else's email).
const CONTACT_GUID = /^co_[a-z0-9]{13}(?:[a-z0-9]{7})?$/

// Only the error's name: its message can quote the cookie or the URL.
const logFailure = (event: string, error: any) =>
  logEvent('error', event, {error_name: error?.name})

/**
 * @param timeout The amount of time to wait, body included. If Customer.io is
 *                slower than this we show the page without it, because the
 *                middleware has to answer within 1.5s.
 */
async function fetchCustomer(
  cioId: string,
  timeout: number = 400,
): Promise<CIOCustomer | null> {
  if (typeof cioId !== 'string' || !CONTACT_GUID.test(cioId)) return null

  const controller = new AbortController()
  const id = setTimeout(() => controller.abort(), timeout)

  try {
    const response = await fetch(
      `${CIO_BASE_URL}/customers/${encodeURIComponent(cioId)}/attributes`,
      {
        headers: new Headers({
          Authorization: `Bearer ${process.env.CUSTOMER_IO_APPLICATION_API_KEY}`,
        }),
        signal: controller.signal,
      },
    )

    // An error's body is JSON too, and it isn't a customer.
    if (!response.ok) {
      // Not everyone has a profile there.
      if (response.status !== 404) {
        logEvent('error', 'cio.customer_fetch_failed', {
          status: response.status,
        })
      }
      response.body?.cancel().catch(() => {})
      return null
    }

    const body: any = await response.json()
    const customer = body?.customer === undefined ? body : body.customer
    // Only the person we asked about.
    return customer?.id != null && String(customer.id) === cioId
      ? customer
      : null
  } catch (error) {
    if (controller.signal.aborted) {
      logEvent('warn', 'cio.customer_fetch_failed', {error_name: 'timeout'})
    } else {
      logFailure('cio.customer_fetch_failed', error)
    }
    return null
  } finally {
    clearTimeout(id)
  }
}

/**
 * Loads customer data from customer.io first checking if a customer is supplied
 * (via cookie) and then loading the customer async via the CIO api if not.
 *
 * Since edge functions on Vercel **require** a response within 1.5s we have a
 * safety net fallback that times out the request as some users globally have a slow
 * response here.
 *
 * Those users will have the `customer` cookie filled in later in the client side environment
 * where hard limits on response times aren't imposed.
 *
 * @see {@link https://vercel.com/docs/concepts/functions/edge-functions#maximum-execution-duration}
 *
 * @param cioId the customer.io id to load
 * @param customer optional customer object likely loaded from cookies
 * @returns customer
 */
export const loadCio = async (
  cioId: string,
  customer?: any,
): Promise<CIOCustomer | null> => {
  try {
    if (customer) {
      customer = JSON.parse(customer) as CIOCustomer
      if (customer !== 'undefined' && customer?.id === cioId) {
        return customer
      }
    }
  } catch (error) {
    logFailure('cio.customer_cookie_unreadable', error)
  }

  return fetchCustomer(cioId)
}
