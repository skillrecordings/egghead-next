import axios from 'axios'
import {hasRequestId, railsRefusedSignIn} from '@/utils/rails-answer'
import {logEvent} from '@/utils/structured-log'

const eggAxios = axios.create({
  baseURL: process.env.NEXT_PUBLIC_AUTH_DOMAIN,
  timeout: 10000,
})

export type Gift = {
  claim_url: string
  claimed: boolean
  duration_months: number
}

export type GiftAnswer =
  | {status: 'found'; gift: Gift}
  | {status: 'login'}
  | {status: 'not-found'}
  | {status: 'unavailable'}

export async function getGift(
  guid: string,
  token: string,
): Promise<GiftAnswer> {
  try {
    const {data, status, headers} = await eggAxios.get(
      `/api/v1/gifts/${encodeURIComponent(guid)}`,
      {headers: {authorization: `Bearer ${token}`}},
    )
    if (!hasRequestId(headers)) return unavailable(status)
    return data && typeof data === 'object' && typeof data.claimed === 'boolean'
      ? {status: 'found', gift: data}
      : {status: 'not-found'}
  } catch (error: unknown) {
    const response = axios.isAxiosError(error) ? error.response : undefined
    if (railsRefusedSignIn(error)) return {status: 'login'}
    if (response?.status === 404 && hasRequestId(response.headers)) {
      return {status: 'not-found'}
    }
    return unavailable(response?.status ?? null)
  }
}

function unavailable(status: number | null): GiftAnswer {
  // Without the gift's address, which is only for the person it's for.
  logEvent('warn', 'gift.load.failed', {status})
  return {status: 'unavailable'}
}
