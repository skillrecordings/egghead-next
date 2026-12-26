import {ACCESS_TOKEN_KEY} from './auth'
import serverCookie from 'cookie'
import {CIO_IDENTIFIER_KEY} from '@/config'
import {isValidCioId} from '@/utils/cio/cio-id'

export {isValidCioId}

export function getTokenFromCookieHeaders(serverCookies: string) {
  const parsedCookie = serverCookie.parse(serverCookies)
  const eggheadToken = parsedCookie[ACCESS_TOKEN_KEY] || ''
  // Not `_cioid`: that's whoever Customer.io's script saw last, who may be
  // somebody else.
  const rawCioId = parsedCookie[CIO_IDENTIFIER_KEY] || ''
  // The cio cookie is unsigned client input; anything malformed is anonymous.
  const cioId = isValidCioId(rawCioId) ? rawCioId : ''
  return {cioId, eggheadToken, loginRequired: eggheadToken.length <= 0}
}
