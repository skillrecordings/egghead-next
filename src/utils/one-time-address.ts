// Some addresses are only for the person they were sent to: the one signing in
// comes back to, an invite, a gift, an invoice, or one with their email in it.
// Pages opened from one load no third-party scripts, for as long as that page
// load lasts.

declare global {
  interface Window {
    __oneTimeAddress?: boolean
    __signInReturn?: string
    __showAsUser?: string
    __mailLinkId?: string
  }
}

// The page and our own log share these.
const VALUES = [
  'access_token',
  'refresh_token',
  'id_token',
  'token',
  'code',
  'session_id',
  'transaction_id',
  'show-as-user',
  'email',
]
const PATHS = [
  'redirect',
  'discord/callback',
  'team-invite',
  'gifts/claim',
  'editor_invites',
  'account-ownership-transfer',
  'email-change-request',
  'invoices',
  'workshop/invoice',
  'workshop/cursor/invoice',
  'workshop/claude-code/invoice',
]

// With the address after it, where a reload finds who an email link was for.
const MAIL_LINK_KEY = 'mail_link:'

/**
 * Goes first in <head>, before every other script. It's plain old JavaScript
 * because nothing compiles it.
 *
 * It also takes the sign-in out of the address, for `signInReturn` and
 * `showAsUser` to pick up, and leaves the rest of the address out of the next
 * page's referrer.
 *
 * Going back to one of these addresses inside the app loads the page anew. This
 * listener comes before the routers' own, so they don't see the move.
 *
 * On any page it takes out who an email link was sent to, for `mailLinkId`.
 * That alone doesn't make an address one-time. Our unsubscribe page gets a
 * random `link` instead, see `keepUnsubscribeLink`.
 */
export const ONE_TIME_ADDRESS_SCRIPT = `(function () {
  var values = /[?#&](${VALUES.join('|')})=/i;
  var paths = /^\\/+(${PATHS.join('|').replace(/\//g, '\\/')})(\\/|$)/i;
  function oneTime() {
    return paths.test(location.pathname) || values.test(location.search + location.hash.replace('#', '&'));
  }
  var parts = location.search.slice(1).split('&');
  var others = parts.filter(function (part) { return !/^cio_id(=|$)/.test(part); });
  if (others.length < parts.length) {
    window.__mailLinkId = new URLSearchParams(location.search).get('cio_id') || '';
    // Before the routers read the address, so that they know it this way too.
    if (location.pathname === '/unsubscribed') {
      others = others.filter(function (part) { return !/^link(=|$)/.test(part); });
      others.push('link=' + Math.random().toString(36).slice(2, 10));
    }
    history.replaceState(history.state, '', location.origin + location.pathname + (others.length ? '?' + others.join('&') : '') + location.hash);
    // Somebody can reload before our own code has started. An empty one counts on
    // our unsubscribe page: then it's nobody we know.
    try {
      if (!oneTime() && (window.__mailLinkId || location.pathname === '/unsubscribed')) sessionStorage.setItem('${MAIL_LINK_KEY}' + location.pathname + location.search, window.__mailLinkId);
    } catch (error) {}
  }
  if (!oneTime()) {
    addEventListener('popstate', function (event) {
      if (!oneTime()) return;
      event.stopImmediatePropagation();
      var address = location.href;
      // Never the same but for its ending: replacing that wouldn't load anything.
      history.replaceState(null, '', '/?reopening');
      location.replace(address);
    }, true);
    return;
  }
  window.__oneTimeAddress = true;
  var policy = document.createElement('meta');
  policy.name = 'referrer';
  policy.content = 'strict-origin';
  document.head.appendChild(policy);
  var hash = location.hash;
  var search = new URLSearchParams(location.search);
  if (/[#&]access_token=/i.test(hash)) {
    window.__signInReturn = hash;
    hash = '';
  }
  if (search.has('show-as-user')) {
    window.__showAsUser = search.get('show-as-user');
    search.delete('show-as-user');
  }
  // The server gives this page its code.
  if (/^\\/+discord\\/callback/i.test(location.pathname)) search.delete('code');
  search = search.toString();
  if (search !== new URLSearchParams(location.search).toString() || hash !== location.hash) {
    history.replaceState(history.state, '', location.pathname + (search && '?' + search) + hash);
  }
})();`

export function allowsThirdPartyScripts() {
  return typeof window !== 'undefined' && !window.__oneTimeAddress
}

let kept = ''
let keptUser = ''

/** The part after `#` that signing in came back with, or what's there now. */
export function signInReturn() {
  if (typeof window === 'undefined') return ''
  if (window.__signInReturn) {
    kept = window.__signInReturn
    delete window.__signInReturn
  }
  return kept || window.location.hash || ''
}

/** The member that staff asked to see the site as. */
export function showAsUser() {
  if (typeof window === 'undefined') return ''
  if (window.__showAsUser) {
    // Rails sends a plus as it is, which reads as a space.
    keptUser = window.__showAsUser.replace(/ /g, '+')
    delete window.__showAsUser
  }
  return keptUser
}

/**
 * Who the email link that opened this page was sent to. It's there once, empty
 * if the link was, and undefined if there was no such link.
 */
export function mailLinkId(): string | undefined {
  if (typeof window === 'undefined') return undefined
  const id = window.__mailLinkId
  delete window.__mailLinkId
  try {
    const {pathname, search} = window.location
    const key = MAIL_LINK_KEY + pathname + search
    const kept = window.sessionStorage.getItem(key)
    window.sessionStorage.removeItem(key)
    // Opened anew it's another visit, maybe somebody else's. Each unsubscribe
    // link has an address of its own. Older Safari doesn't say.
    const visit = performance.getEntriesByType?.('navigation')[0] as
      | PerformanceNavigationTiming
      | undefined
    if (pathname === '/unsubscribed' || visit?.type !== 'navigate')
      return id ?? kept ?? undefined
  } catch {
    // Then only this page load knows it.
  }
  return id
}

/** It works once, so whoever uses it forgets it. */
export function forgetSignInReturn() {
  if (typeof window !== 'undefined') {
    delete window.__signInReturn
    delete window.__showAsUser
  }
  kept = ''
  keptUser = ''
}

const HIDDEN = '[hidden]'
// An address inside another one, as in ?next=, has its marks encoded. The
// limits keep these quick on a long text.
const SLASH = '(?:\\/|%2F){1,8}'
const PAGES = [...PATHS, 'api/cio/identify'].join('|').replace(/\//g, SLASH)
const AFTER_PATH = new RegExp(
  `(${SLASH}(?:${PAGES})${SLASH})[^?#&\\s"'<>)]+`,
  'gi',
)
// In an address `code` is for one person. In an error it says what went wrong.
const NAMES = [
  ...VALUES.filter((name) => name !== 'code'),
  'cio_id',
  '_cio_id',
].join('|')
const AFTER_NAME = new RegExp(
  `((?:(?:^|[?&#\\s]|%3F|%26|%23)(?:${NAMES})|(?:^|[?&#]|%3F|%26|%23)code)(?:=|%3D))[^&#\\s"'<>)]+`,
  'gi',
)
const IN_JSON = new RegExp(`("(?:${NAMES})"\\s*:\\s*")[^"]+`, 'gi')
// Not logo@2x.png.
const EMAIL =
  /[^\s@"'<>()=&?/:,]{1,100}(?:@|%40)(?!\d+(?:\.\d+)?x\.(?:png|jpe?g|gif|webp|avif|svg)(?!\.?[\w-]))[^\s@"'<>()=&?/:,]{1,100}\.[a-z]{2,20}/gi

/** The page an address is for, without what's only for one person. */
export function addressForLog(address: string) {
  const page = address.replace(AFTER_PATH, `$1${HIDDEN}`)
  // Next can repeat that part in the query, by a name of its own.
  const whole =
    page === address
      ? page
      : page.replace(/([?&][^=&#\s]{1,100}=)[^&#\s]+/g, `$1${HIDDEN}`)
  return whole.replace(AFTER_NAME, `$1${HIDDEN}`).replace(EMAIL, '[email]')
}

/** What an error says, without addresses that are only for one person. */
export function errorForLog(error: unknown) {
  const message = error instanceof Error ? error.message : String(error)
  return addressForLog(message).replace(IN_JSON, `$1${HIDDEN}`)
}
