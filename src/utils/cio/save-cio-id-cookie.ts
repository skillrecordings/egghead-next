import cookie from '../cookies'
import {CIO_IDENTIFIER_KEY} from '@/config'

// Where Customer.io's own script keeps the id it last identified.
const TRACKER_ID_KEY = '_cioid'

// An email link opened in this page load has said who's here.
let isFromLink = false

const domainCookie = () => ({
  domain: process.env.NEXT_PUBLIC_AUTH_COOKIE_DOMAIN,
  path: '/',
})

function resetTracker() {
  try {
    // `push` works before the script has loaded, and `reset` doesn't.
    window._cio?.push(['reset'])
  } catch {
    // Tracking must never get in the way of signing out.
  }
  // The page may be gone before the script gets to it.
  cookie.remove(TRACKER_ID_KEY, domainCookie())
}

/**
 * Keeps the `cio_id` cookie to the person who is signed in. With no id, it's
 * removed, so the last person on this browser isn't tracked as this one.
 *
 * There can be two: ours, and the middleware's, which has a domain. A browser
 * keeps both and may read either, so the middleware's always goes.
 */
export default function saveCioIdCookie(id?: string | null) {
  isFromLink = false
  cookie.remove(CIO_IDENTIFIER_KEY, domainCookie())

  if (id) {
    cookie.set(CIO_IDENTIFIER_KEY, id, {sameSite: 'lax'})
  } else {
    cookie.remove(CIO_IDENTIFIER_KEY, {path: '/'})
    resetTracker()
  }
}

/** The id in an email link, which works without signing in. */
export function saveCioIdFromLink(id: string) {
  saveCioIdCookie(id)
  isFromLink = true
}

/**
 * For a login that ran out or was refused. An email link opened just now keeps
 * its id, because pages like /unsubscribed need it.
 */
export function forgetEndedSessionCioId() {
  if (isFromLink) {
    resetTracker()
  } else {
    saveCioIdCookie(null)
  }
}
