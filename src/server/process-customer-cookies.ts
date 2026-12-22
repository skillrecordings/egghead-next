import {NextRequest, NextResponse} from 'next/server'
import {
  ACCESS_TOKEN_KEY,
  CIO_CUSTOMER_OBJECT_KEY,
  CIO_IDENTIFIER_KEY,
  EGGHEAD_USER_COOKIE_KEY,
} from '../config'
import {lookupUser} from '../lib/current-user'
import {
  cioCustomerIsMember,
  clearCustomerIdCookie,
  clearCustomerObjectCookie,
  serializeCustomerCookie,
  setCustomerCookie,
} from './customer-io-cookies'
import {loadCio} from '../lib/customer'
import {
  clearAccessTokenCookie,
  clearUserCookie,
  setUserCookie,
} from './egghead-user-cookies'

const sameCookieValue = (
  currentValue: string | undefined,
  nextValue: string | null,
) => {
  if (typeof currentValue !== 'string') return false
  if (currentValue === nextValue) return true

  try {
    return decodeURIComponent(currentValue) === nextValue
  } catch {
    return false
  }
}

const serializeUserCookie = (user: any) => {
  if (!user) return null
  return JSON.stringify(user)
}

export async function getCookiesForRequest(req: NextRequest) {
  const eggheadAccessToken = req.cookies.get(ACCESS_TOKEN_KEY)
    ?.value as unknown as string

  const lookup = eggheadAccessToken
    ? await lookupUser(
        eggheadAccessToken,
        req.cookies.get(EGGHEAD_USER_COOKIE_KEY)?.value,
      )
    : null
  const user = lookup?.status === 'user' ? lookup.user : null
  const shouldClearAccessToken = lookup?.status === 'rejected'
  // We couldn't ask Rails in time. Show the signed-out page this once, but
  // leave the login alone.
  const isUserUnknown = lookup?.status === 'unknown'

  // Look Customer.io up only when Rails itself just told us who this is, by
  // their own contact id. The `cio_id` cookie and query, and the unsigned user
  // cookie, are all visitor-controlled, so none of them can pick a profile.
  // Someone known only from the user cookie gets no lookup, and their
  // membership comes from that cookie's `is_pro` and `is_instructor`.
  const customerId =
    lookup?.status === 'user' && lookup.source === 'rails'
      ? lookup.user.contact_id
      : null

  const customer = customerId
    ? await loadCio(customerId, req.cookies.get(CIO_CUSTOMER_OBJECT_KEY)?.value)
    : null

  const isMember = cioCustomerIsMember(customer, user)
  const isLoggedInMember = Boolean(isMember && user)

  return {
    user,
    customer,
    isMember,
    isLoggedInMember,
    shouldClearAccessToken,
    isUserUnknown,
  }
}

export function setCookiesForResponse(
  res: NextResponse,
  req: NextRequest,
  user: any,
  customer: any,
  shouldClearAccessToken = false,
  isUserUnknown = false,
) {
  const hasCioIdCookie = req.cookies.has(CIO_IDENTIFIER_KEY)
  const hasCioObjectCookie = req.cookies.has(CIO_CUSTOMER_OBJECT_KEY)
  const hasUserCookie = req.cookies.has(EGGHEAD_USER_COOKIE_KEY)

  const currentCioIdCookie = req.cookies.get(CIO_IDENTIFIER_KEY)?.value
  const currentCioObjectCookie = req.cookies.get(CIO_CUSTOMER_OBJECT_KEY)?.value
  const currentUserCookie = req.cookies.get(EGGHEAD_USER_COOKIE_KEY)?.value

  if (customer) {
    try {
      const nextCustomerId = customer?.id ? String(customer.id) : null
      const nextCustomerObject = serializeCustomerCookie(customer)
      const customerCookiesChanged =
        !sameCookieValue(currentCioIdCookie, nextCustomerId) ||
        !sameCookieValue(currentCioObjectCookie, nextCustomerObject)

      if (customerCookiesChanged) {
        setCustomerCookie(res, customer)
      }
    } catch (e) {
      clearCustomerIdCookie(res)
      clearCustomerObjectCookie(res)
      console.error('error setting user cookie', e)
    }
  } else {
    // Old ones hold the whole profile, email and location included, so clear
    // it for everyone.
    if (hasCioObjectCookie) clearCustomerObjectCookie(res)
    // A logged-out visitor's `cio_id` is set by the browser for client-side
    // identify, so leave that one alone.
    if (user && hasCioIdCookie) clearCustomerIdCookie(res)
  }

  if (user) {
    try {
      const nextUserCookie = serializeUserCookie(user)
      if (!sameCookieValue(currentUserCookie, nextUserCookie)) {
        setUserCookie(res, user)
      }
    } catch (e) {
      clearUserCookie(res)
      console.error('error setting user cookie', e)
    }
  } else if (hasUserCookie && !isUserUnknown) {
    clearUserCookie(res)
  }

  if (shouldClearAccessToken) {
    clearAccessTokenCookie(res)
  }

  // This page may be wrong for them, so nothing should keep a copy of it.
  if (isUserUnknown) {
    res.headers.set('Cache-Control', 'private, no-store')
  }

  return res
}
