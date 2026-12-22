import {logEvent} from '@/utils/structured-log'

/**
 * What Rails told us about a login token.
 * - `user`: it's good, and here's who it belongs to.
 * - `rejected`: Rails refused it. This is the only answer that means signed out.
 * - `unknown`: we couldn't tell. Rails was slow, down, or limiting us, so the
 *   token may well be fine. Never delete a login over this.
 *
 * `source` says where the user came from. The user cookie isn't signed, so a
 * visitor can put anything in it. Only `rails` proves who someone is.
 */
export type UserLookup =
  | {status: 'user'; user: any; source: 'cookie' | 'rails'}
  | {status: 'rejected'}
  | {status: 'unknown'}

const unknown = (reason: string, httpStatus?: number): UserLookup => {
  logEvent('warn', 'auth.current_user_unknown', {
    reason,
    ...(httpStatus ? {http_status: httpStatus} : {}),
  })
  return {status: 'unknown'}
}

// We won't read this body, so let the connection go.
const discardBody = (response: Response) => {
  response.body?.cancel().catch(() => {})
}

/**
 * Whether a 401 or 403 is Rails refusing the token, not something in front of
 * it (a firewall, the CDN, our origin check) turning the request away.
 *
 * Rails puts `x-request-id` on its own answers, and refuses a token with an
 * empty 403. The origin check answers before Rails adds that header, and its
 * 403 has a body.
 */
async function isRefusedByRails(response: Response) {
  if (!response.headers.has('x-request-id')) {
    discardBody(response)
    return false
  }
  if (response.status === 401) {
    discardBody(response)
    return true
  }
  return !(await response.text()).trim()
}

/**
 * Asks Rails who a token belongs to.
 * @param timeout The amount of time to wait, body included. Needs to be short
 *                because this is used in the middleware which has a 1.5s total
 *                execution time.
 */
async function fetchEggheadUser(
  token: string,
  timeout: number = 600,
): Promise<UserLookup> {
  const controller = new AbortController()
  const id = setTimeout(() => controller.abort(), timeout)

  try {
    const response = await fetch(
      `${process.env.NEXT_PUBLIC_AUTH_DOMAIN}/api/v1/users/current?minimal=true`,
      {
        headers: new Headers({Authorization: `Bearer ${token}`}),
        signal: controller.signal,
      },
    )

    if (response.status === 401 || response.status === 403) {
      return (await isRefusedByRails(response))
        ? {status: 'rejected'}
        : unknown('blocked', response.status)
    }
    if (!response.ok) {
      discardBody(response)
      return unknown('http_error', response.status)
    }

    const body = await response.text()
    let user: any
    try {
      user = JSON.parse(body)
    } catch {
      return unknown('not_json', response.status)
    }

    return user?.id
      ? {status: 'user', user, source: 'rails'}
      : unknown('no_user_id', response.status)
  } catch {
    return unknown(controller.signal.aborted ? 'timeout' : 'network_error')
  } finally {
    clearTimeout(id)
  }
}

/**
 * Who a token belongs to: from the user cookie if there's a usable one,
 * otherwise from Rails.
 */
export const lookupUser = async (
  token: string,
  userCookie?: string,
): Promise<UserLookup> => {
  if (userCookie) {
    try {
      const user = JSON.parse(userCookie)
      if (user?.id) return {status: 'user', user, source: 'cookie'}
    } catch {
      // An unreadable cookie is the same as none.
    }
  }

  return fetchEggheadUser(token)
}

export const loadUser = async (token: string): Promise<any> => {
  const lookup = await lookupUser(token)
  return lookup.status === 'user' ? lookup.user : false
}
