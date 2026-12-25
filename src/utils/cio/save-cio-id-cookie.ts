import cookie from '../cookies'
import {CIO_IDENTIFIER_KEY} from '@/config'

// Where Customer.io's own script keeps the id it last identified, and the one
// it makes up for a visitor it doesn't know.
const TRACKER_ID_KEY = '_cioid'
const TRACKER_ANONYMOUS_ID_KEY = '_cioanonid'

// An email link opened in this page load has said who's here.
let isFromLink = false

// A browser keeps one with a domain and one without as two cookies.
function removeBoth(name: string) {
  cookie.remove(name, {
    domain: process.env.NEXT_PUBLIC_AUTH_COOKIE_DOMAIN,
    path: '/',
  })
  cookie.remove(name, {path: '/'})
}

function decoded(value: string) {
  try {
    return decodeURIComponent(value)
  } catch {
    return value
  }
}

// `cookie.get` only sees the first.
const copiesOf = (name: string) =>
  document.cookie
    .split('; ')
    .filter((pair) => pair.startsWith(`${name}=`))
    .map((pair) => decoded(pair.slice(name.length + 1)))

function resetTracker() {
  try {
    // `push` works before the script has loaded, and `reset` doesn't.
    window._cio?.push(['reset'])
  } catch {
    // Tracking must never get in the way of signing out.
  }
  // The page may be gone before the script gets to it.
  removeBoth(TRACKER_ID_KEY)
  removeBoth(TRACKER_ANONYMOUS_ID_KEY)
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
  removeBoth(CIO_IDENTIFIER_KEY)

  if (id) {
    cookie.set(CIO_IDENTIFIER_KEY, id, {sameSite: 'lax'})
  } else {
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
  if (!isFromLink) {
    saveCioIdCookie(null)
  } else if (
    copiesOf(TRACKER_ID_KEY).some((id) => id !== cookie.get(CIO_IDENTIFIER_KEY))
  ) {
    // No reset: the script may be about to identify the person in the link.
    removeBoth(TRACKER_ID_KEY)
  }
}
