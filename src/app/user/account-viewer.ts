import axios from 'axios'
import {cookies} from 'next/headers'
import {cache} from 'react'
import fetchEggheadUser from '@/api/egghead/users/from-token'
import {ACCESS_TOKEN_KEY} from '@/utils/auth'
import {logEvent} from '@/utils/structured-log'

// GraphQL errors can include the full request in their message.
export function accountErrorFields(error: unknown) {
  const {name, response} = (error ?? {}) as {
    name?: unknown
    response?: {status?: unknown}
  }
  return {
    http_status: typeof response?.status === 'number' ? response.status : null,
    error_name: typeof name === 'string' ? name : 'UnknownError',
  }
}

// The layout and activity page both need the same Rails answer. React shares
// this lookup only within the current server render, never between requests.
export const getAccountViewer = cache(async () => {
  const token = (await cookies()).get(ACCESS_TOKEN_KEY ?? '')?.value
  if (!token) return {status: 'guest'} as const

  try {
    const user = await fetchEggheadUser(token, false)
    if (user?.id) return {status: 'member', user, token} as const
    // Rails can return the guest discount object instead of a member.
    if (user && typeof user === 'object' && !Array.isArray(user)) {
      return {status: 'guest'} as const
    }
  } catch (error) {
    const response = axios.isAxiosError(error) ? error.response : undefined
    // As in lib/current-user, distinguish Rails' empty 403 from a proxy block.
    if (
      response?.headers?.['x-request-id'] &&
      (response.status === 401 || (response.status === 403 && !response.data))
    ) {
      return {status: 'guest'} as const
    }
    logEvent('warn', 'account.viewer.unavailable', accountErrorFields(error))
    return {status: 'unavailable'} as const
  }
  logEvent('warn', 'account.viewer.unavailable', {
    http_status: null,
    error_name: 'InvalidViewerResponse',
  })
  return {status: 'unavailable'} as const
})
