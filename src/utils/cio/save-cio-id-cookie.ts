import cookie from '../cookies'
import {CIO_IDENTIFIER_KEY} from '@/config'

/**
 * Keeps the `cio_id` cookie to the person who is signed in. With no id, it's
 * removed, so the last person on this browser isn't tracked as this one.
 *
 * There can be two: ours, and the middleware's, which has a domain. A browser
 * keeps both and may read either, so the middleware's always goes.
 */
export default function saveCioIdCookie(id?: string | null) {
  cookie.remove(CIO_IDENTIFIER_KEY, {
    domain: process.env.NEXT_PUBLIC_AUTH_COOKIE_DOMAIN,
    path: '/',
  })

  if (id) {
    cookie.set(CIO_IDENTIFIER_KEY, id)
  } else {
    cookie.remove(CIO_IDENTIFIER_KEY, {path: '/'})
  }
}
