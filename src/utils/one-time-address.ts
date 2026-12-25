// Some addresses are only for the person they were sent to: the one signing in
// comes back to, an invite, a gift. Pages opened from one load no third-party
// scripts, for as long as that page load lasts.

declare global {
  interface Window {
    __oneTimeAddress?: boolean
    __signInReturn?: string
  }
}

/**
 * Goes first in <head>, before every other script. It's plain old JavaScript
 * because nothing compiles it.
 *
 * It also takes the sign-in out of the address, for `signInReturn` to pick up,
 * and leaves the rest of the address out of the next page's referrer.
 */
export const ONE_TIME_ADDRESS_SCRIPT = `(function () {
  var values = /[?#&](access_token|refresh_token|id_token|token|code|session_id|show-as-user)=/i;
  var paths = /^\\/+(redirect|discord\\/callback|team-invite|gifts\\/claim|account-ownership-transfer|email-change-request)(\\/|$)/i;
  var hash = location.hash;
  if (!paths.test(location.pathname) && !values.test(location.search + hash.replace('#', '&'))) return;
  window.__oneTimeAddress = true;
  var policy = document.createElement('meta');
  policy.name = 'referrer';
  policy.content = 'strict-origin';
  document.head.appendChild(policy);
  if (/[#&]access_token=/i.test(hash)) {
    window.__signInReturn = hash;
    history.replaceState(history.state, '', location.pathname + location.search);
  } else if (/^\\/+discord\\/callback/i.test(location.pathname)) {
    // The server gives this page its code.
    history.replaceState(history.state, '', location.pathname);
  }
})();`

export function allowsThirdPartyScripts() {
  return typeof window !== 'undefined' && !window.__oneTimeAddress
}

let kept = ''

/** The part after `#` that signing in came back with, or what's there now. */
export function signInReturn() {
  if (typeof window === 'undefined') return ''
  if (window.__signInReturn) {
    kept = window.__signInReturn
    delete window.__signInReturn
  }
  return kept || window.location.hash || ''
}

/** It works once, so whoever uses it forgets it. */
export function forgetSignInReturn() {
  if (typeof window !== 'undefined') delete window.__signInReturn
  kept = ''
}
