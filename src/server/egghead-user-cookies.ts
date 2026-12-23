import {NextResponse} from 'next/server'
import {
  ACCESS_TOKEN_KEY,
  EGGHEAD_USER_COOKIE_DAYS,
  EGGHEAD_USER_COOKIE_KEY,
} from '../config'
import {serializeUserCookie} from '../utils/user-cookie'

const authCookieOptions = {
  domain: process.env.NEXT_PUBLIC_AUTH_COOKIE_DOMAIN,
  path: '/',
  secure: process.env.NODE_ENV === 'production',
}

function expireCookie(
  res: NextResponse,
  name: string,
  sameSite: 'lax' | 'strict',
) {
  res.cookies.set(name, '', {
    ...authCookieOptions,
    sameSite,
    expires: new Date(0),
    maxAge: 0,
  })
}

export function setUserCookie(res: NextResponse, user: any) {
  const value = serializeUserCookie(user)
  if (value) {
    res.cookies.set(EGGHEAD_USER_COOKIE_KEY, value, {
      maxAge: EGGHEAD_USER_COOKIE_DAYS * 24 * 60 * 60, // in seconds
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'strict',
      domain: process.env.NEXT_PUBLIC_AUTH_COOKIE_DOMAIN,
    })
  } else {
    clearUserCookie(res)
  }
}

export function clearUserCookie(res: NextResponse) {
  expireCookie(res, EGGHEAD_USER_COOKIE_KEY, 'strict')
}

export function clearAccessTokenCookie(res: NextResponse) {
  expireCookie(res, ACCESS_TOKEN_KEY, 'lax')
}
