import {NextResponse} from 'next/server'
import {
  CIO_IDENTIFIER_KEY as CIO_COOKIE_KEY,
  CIO_CUSTOMER_OBJECT_KEY,
} from '@/config'

const YEAR_COOKIE_MAX_AGE_SECONDS = 60 * 60 * 24 * 365
const TWO_DAY_COOKIE_MAX_AGE_SECONDS = 60 * 60 * 24 * 2

const buildCookieOptions = (
  maxAge: number,
  sameSite: 'lax' | 'strict' = 'strict',
) => {
  const domain = process.env.NEXT_PUBLIC_AUTH_COOKIE_DOMAIN

  return {
    maxAge,
    secure: process.env.NODE_ENV === 'production',
    sameSite,
    path: '/',
    ...(domain ? {domain} : {}),
  }
}

export const getCioIdentifierCookieOptions = () => {
  return buildCookieOptions(YEAR_COOKIE_MAX_AGE_SECONDS, 'lax')
}

/** Ours, with the domain `setCustomerCookie` gives it. */
export function clearCustomerIdCookie(res: NextResponse) {
  res.cookies.set(CIO_COOKIE_KEY, '', {
    ...getCioIdentifierCookieOptions(),
    maxAge: 0,
    expires: new Date(0),
  })
}

/**
 * The one the browser set, which has no domain. `res.cookies` holds one cookie
 * per name and rewrites the headers each time it's used, so this has to come
 * after everything else.
 */
export function clearBrowserCustomerIdCookie(res: NextResponse) {
  res.headers.append(
    'set-cookie',
    `${CIO_COOKIE_KEY}=; Path=/; Max-Age=0; Expires=${new Date(
      0,
    ).toUTCString()}`,
  )
}

export function clearCustomerObjectCookie(res: NextResponse) {
  // A browser only drops a cookie if the domain matches the one it was set
  // with, so use the same options as `setCustomerCookie`.
  res.cookies.set(CIO_CUSTOMER_OBJECT_KEY, '', {
    ...buildCookieOptions(0),
    expires: new Date(0),
  })
}

/**
 * Keeps only what the site reads. The profile also holds the person's email and
 * rough location, and nothing on the page needs those in a cookie.
 */
export function serializeCustomerCookie(customer: any) {
  if (!customer) return null

  const {id, attributes} = customer
  return JSON.stringify({
    id,
    attributes: {pro: attributes?.pro, instructor: attributes?.instructor},
  })
}

export function setCustomerCookie(res: NextResponse, customer: any) {
  if (customer?.id) {
    res.cookies.set(
      CIO_COOKIE_KEY,
      customer.id,
      getCioIdentifierCookieOptions(),
    )
  }

  const value = serializeCustomerCookie(customer)
  if (value) {
    res.cookies.set(
      CIO_CUSTOMER_OBJECT_KEY,
      value,
      buildCookieOptions(TWO_DAY_COOKIE_MAX_AGE_SECONDS),
    )
  }
}

export function cioCustomerIsMember(customer: any, user: any) {
  return (
    [customer?.attributes?.pro, customer?.attributes?.instructor].includes(
      'true',
    ) ||
    user?.is_pro ||
    user?.is_instructor
  )
}
