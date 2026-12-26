import axios from 'axios'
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
    const {data} = await eggAxios.get(
      `/api/v1/gifts/${encodeURIComponent(guid)}`,
      {headers: {authorization: `Bearer ${token}`}},
    )
    return data && typeof data === 'object' && typeof data.claimed === 'boolean'
      ? {status: 'found', gift: data}
      : {status: 'not-found'}
  } catch (error: unknown) {
    const response = axios.isAxiosError(error) ? error.response : undefined
    // As in app/user/account-viewer: Rails signs its answers, and refuses a
    // sign-in with an empty 403. Anything else is something in between.
    if (
      response?.headers?.['x-request-id'] &&
      (response.status === 401 || (response.status === 403 && !response.data))
    ) {
      return {status: 'login'}
    }
    if (response?.status === 404) return {status: 'not-found'}
    // Without the gift's address, which is only for the person it's for.
    logEvent('warn', 'gift.load.failed', {status: response?.status ?? null})
    return {status: 'unavailable'}
  }
}
