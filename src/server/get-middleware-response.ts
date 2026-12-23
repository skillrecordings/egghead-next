import {rewriteToPath} from './rewrite-next-response-to-path'
import {NextRequest, NextResponse} from 'next/server'
import {
  getCookiesForRequest,
  setCookiesForResponse,
} from './process-customer-cookies'
import {Ratelimit} from '@upstash/ratelimit'
import {kv} from '@vercel/kv'
import {ipAddress} from '@vercel/functions'

export const SITE_ROOT_PATH = '/'
export const PRICING_PAGE_PATH = '/pricing'
export const SEARCH_PAGE_PATH = '/q'

const ratelimit = new Ratelimit({
  redis: kv,
  limiter: Ratelimit.slidingWindow(100, '5s'),
  analytics: false,
  prefix: 'egh-next-ratelimit',
})

const checkRateLimit = async (ip: string) => {
  if (process.env.NODE_ENV === 'development') {
    return {blocked: false}
  }

  const {success} = await ratelimit.limit(ip)

  return {blocked: !success}
}

/**
 * with this approach, logged in users can be shown
 * '/' and anon users '/signup' IN PLACE
 *
 * This looks a lot like the i18n example:
 * https://github.com/vercel/examples/tree/main/edge-functions/i18n
 *
 * an the split testing example that puts them in a bucket:
 * https://github.com/vercel/examples/edge-functions/ab-testing-simple
 *
 */
export async function getMiddlewareResponse(req: NextRequest) {
  let response = NextResponse.next()
  const {
    user,
    customer,
    isMember,
    isLoggedInMember,
    shouldClearAccessToken,
    isUserUnknown,
    isUserFromRails,
  } = await getCookiesForRequest(req)

  if (req.nextUrl.pathname.startsWith(PRICING_PAGE_PATH)) {
    switch (true) {
      case isLoggedInMember:
        response = rewriteToPath('/user/membership', req)
        break
      // A member who isn't signed in. If we couldn't tell, they may well be, so
      // don't ask them to log in.
      case isMember && !isUserUnknown:
        response = rewriteToPath('/login', req)
        break
      default:
        response = NextResponse.next()
    }
  }

  if (req.nextUrl.pathname.startsWith(SEARCH_PAGE_PATH)) {
    switch (true) {
      case isLoggedInMember:
      case isMember:
        response = NextResponse.next()
        break
      default:
        const ip = ipAddress(req) ?? '127.0.0.1'
        const {blocked} = await checkRateLimit(ip)
        response = blocked
          ? NextResponse.redirect(
              new URL(
                `/blocked?prevPath=${encodeURIComponent(req.nextUrl.pathname)}`,
                req.url,
              ),
            )
          : NextResponse.next()
    }
  }

  // Last, and nothing after it: another `response.cookies` call would drop one
  // of its headers.
  return setCookiesForResponse(
    response,
    req,
    user,
    customer,
    shouldClearAccessToken,
    isUserUnknown,
    isUserFromRails,
  )
}
