import {logEvent} from '@/utils/structured-log'

/**
 * What Rails told us about a login token.
 * - `user`: it's good, and here's who it belongs to.
 * - `rejected`: Rails refused it. This is the only answer that means signed out.
 * - `unknown`: we couldn't tell. Rails was slow, down, or limiting us, so the
 *   token may well be fine. Never delete a login over this.
 */
export type UserLookup =
  | {status: 'user'; user: any}
  | {status: 'rejected'}
  | {status: 'unknown'}

const unknown = (reason: string, httpStatus?: number): UserLookup => {
  logEvent('warn', 'auth.current_user_unknown', {
    reason,
    ...(httpStatus ? {http_status: httpStatus} : {}),
  })
  return {status: 'unknown'}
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

    if (response.status === 401) return {status: 'rejected'}
    if (response.status === 403) {
      // Rails refuses a token with an empty 403. One with a body is a firewall
      // or the origin check turning the request away, not the token.
      const body = await response.text()
      return body.trim() ? unknown('blocked', 403) : {status: 'rejected'}
    }
    if (!response.ok) return unknown('http_error', response.status)

    const body = await response.text()
    let user: any
    try {
      user = JSON.parse(body)
    } catch {
      return unknown('not_json', response.status)
    }

    return user?.id
      ? {status: 'user', user}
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
      if (user?.id) return {status: 'user', user}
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
