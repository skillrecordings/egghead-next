import OAuthClient from 'client-oauth2'
import analytics from '@/utils/analytics'
import axios from 'axios'
import get from 'lodash/get'
import cookie from './cookies'
import saveCioIdCookie, {
  forgetEndedSessionCioId,
} from './cio/save-cio-id-cookie'
import * as serverCookie from 'cookie'
import getAccessTokenFromCookie from './get-access-token-from-cookie'
import {forgetSignInReturn, signInReturn} from './one-time-address'
import {logEvent} from './structured-log'
import {serializeUserCookie} from './user-cookie'
import {
  ACCESS_TOKEN_KEY as CONFIG_ACCESS_TOKEN,
  EGGHEAD_USER_COOKIE_DAYS,
  EGGHEAD_USER_COOKIE_KEY,
} from '../config'

const http = axios.create()

export const ACCESS_TOKEN_KEY = CONFIG_ACCESS_TOKEN
export const EXPIRES_AT_KEY = 'eh_token_expiration'
export const AUTH_DOMAIN = process.env.NEXT_PUBLIC_AUTH_DOMAIN
const AUTH_CLIENT_ID = process.env.NEXT_PUBLIC_CLIENT_ID
const AUTH_REDIRECT_URL = process.env.NEXT_PUBLIC_REDIRECT_URI

export const USER_KEY = 'eh_user_2020_11_22'
export const VIEWING_AS_USER_KEY = 'eh_viewing_as_user_2020_11_22'

type AuthorizationHeader = {
  Authorization: string
}

export const getAuthorizationHeader = () => {
  const token = getAccessTokenFromCookie()
  const authorizationHeader: AuthorizationHeader = token && {
    Authorization: `Bearer ${token}`,
  }

  return authorizationHeader
}

export function getTokenFromCookieHeaders(serverCookies = '') {
  const parsedCookie = serverCookie.parse(serverCookies)
  const eggheadToken = parsedCookie[ACCESS_TOKEN_KEY] || ''
  return {eggheadToken, loginRequired: eggheadToken.length <= 0}
}

const SIGN_OUT_LIMIT_MS = 5000

// Tells Rails this browser is done with its token. Nobody waits for it: signing out works the same
// whatever happens here. It's a plain form with no extra headers, so the browser sends it without
// asking first, and keepalive lets it finish after the page has gone.
export function endToken(token: unknown) {
  if (!AUTH_DOMAIN || typeof token !== 'string' || !token) return
  try {
    const limit = new AbortController()
    const timer = setTimeout(() => limit.abort(), SIGN_OUT_LIMIT_MS)
    fetch(`${AUTH_DOMAIN}/api/v1/sign_out`, {
      method: 'POST',
      body: new URLSearchParams({token}),
      credentials: 'omit',
      keepalive: true,
      // Our token goes to Rails or nowhere.
      redirect: 'error',
      signal: limit.signal,
    })
      .catch(() => {})
      .finally(() => clearTimeout(timer))
  } catch {
    // an old browser: carry on signing out
  }
}

const SIXTY_DAYS_IN_SECONDS = JSON.stringify(60 * 24 * 60 * 60)

// The cookie says who's signed in, and storage only has a copy. If that's full,
// the old copy goes too: it can be somebody else's, or say that this login ran out.
function keepCopy(key: string, value: string) {
  try {
    localStorage.setItem(key, value)
  } catch {
    localStorage.removeItem(key)
  }
}

// Sign-in diagnostics. Reports presence booleans only, never token values.
// After refresh: refresh_ok, cleared (zombie cleanup removed the cookie), or
// refresh_null (no user, cookie kept). A rejected refresh reports refresh_null
// or cleared depending on the cookie.
export function reportCookieReadback(step: 'set' | 'refresh', user?: unknown) {
  try {
    const cookieReadOk = Boolean(cookie.get(ACCESS_TOKEN_KEY))
    const body = JSON.stringify({
      step:
        step === 'set'
          ? 'set'
          : user
          ? 'refresh_ok'
          : cookieReadOk
          ? 'refresh_null'
          : 'cleared',
      cookieReadOk,
      localStorageOk: Boolean(localStorage.getItem(ACCESS_TOKEN_KEY)),
      fromRedirect: window.location.pathname === '/redirect',
    })
    if (navigator.sendBeacon) navigator.sendBeacon('/api/auth-readback', body)
  } catch {
    // diagnostics must never affect sign-in
  }
}

export default class Auth {
  eggheadAuth: OAuthClient

  constructor(redirectUri?: string) {
    this.eggheadAuth = new OAuthClient({
      clientId: AUTH_CLIENT_ID,
      authorizationUri: `${AUTH_DOMAIN}/oauth/authorize`,
      accessTokenUri: `${AUTH_DOMAIN}/oauth/token`,
      redirectUri: redirectUri || AUTH_REDIRECT_URL,
    })
    this.requestSignInEmail = this.requestSignInEmail.bind(this)
    this.login = this.login.bind(this)
    this.logout = this.logout.bind(this)
    this.signOut = this.signOut.bind(this)
    this.handleAuthentication = this.handleAuthentication.bind(this)
    this.handleAccessTokenAuthentication =
      this.handleAccessTokenAuthentication.bind(this)
    this.isAuthenticated = this.isAuthenticated.bind(this)
    this.refreshUser = this.refreshUser.bind(this)
    this.monitor = this.monitor.bind(this)
  }

  becomeUser(email: any, accessToken: any) {
    if (typeof localStorage === 'undefined') {
      return
    }

    accessToken = accessToken ?? getAccessTokenFromCookie()

    return http
      .post(
        `${AUTH_DOMAIN}/api/v1/users/become_user?email=${encodeURIComponent(
          email,
        )}&client_id=${AUTH_CLIENT_ID}`,
        {},
        {
          headers: {
            Authorization: `Bearer ${accessToken}`,
          },
        },
      )
      .then(({data, status}) => {
        if (
          status !== 200 ||
          typeof data?.access_token?.token !== 'string' ||
          !data.access_token.token ||
          !data.user?.id
        ) {
          logEvent('debug', 'auth.become_user.unusable_response', {status})
          return
        }

        const expiresAt = JSON.stringify(
          data.access_token.expires_in * 1000 + new Date().getTime(),
        )
        const user = data.user

        keepCopy(ACCESS_TOKEN_KEY, data.access_token.token)
        keepCopy(EXPIRES_AT_KEY, expiresAt)
        keepCopy(USER_KEY, JSON.stringify(user))

        saveCioIdCookie(user.contact_id)

        // It's still the last person's. The next look at the account writes a new one.
        cookie.remove(EGGHEAD_USER_COOKIE_KEY, {
          domain: process.env.NEXT_PUBLIC_AUTH_COOKIE_DOMAIN,
          path: '/',
        })
        cookie.set(ACCESS_TOKEN_KEY, data.access_token.token, {
          expires: parseInt(expiresAt, 10),
          domain: process.env.NEXT_PUBLIC_AUTH_COOKIE_DOMAIN,
          sameSite: 'lax',
          secure: process.env.NODE_ENV === 'production',
        })
        // After the token: with this and no token, another tab forgets everything.
        keepCopy(VIEWING_AS_USER_KEY, get(user, 'email'))

        return user
      })
      .catch((error) => {
        const status = error.response?.status
        if (status === 401 || status === 403) {
          return this.clearLocalStorage().then(() => undefined)
        }
        logEvent('debug', 'auth.become_user.request_failed', {status})
      })
  }

  requestSignInEmail(email: string) {
    return http
      .post(`${process.env.NEXT_PUBLIC_AUTH_DOMAIN}/api/v1/users/send_token`, {
        email,
        client_id: process.env.NEXT_PUBLIC_CLIENT_ID,
        redirect_uri: AUTH_REDIRECT_URL,
      })
      .then((response) => {
        if (response.data.redirect_url) {
          try {
            window.location.href = response.data.redirect_url
          } catch (error) {
            console.error('Error redirecting to', response.data.redirect_url)
          }
        }
      })
  }

  login() {
    window.open(this.eggheadAuth.token.getUri())
  }

  // When someone chooses to sign out. `logout` only forgets them in this browser, which is also what
  // we do when a session has run out or couldn't start.
  signOut() {
    // Read before it's cleared.
    endToken(getAccessTokenFromCookie())
    return this.logout()
  }

  logout() {
    return new Promise((resolve) => {
      saveCioIdCookie(null)
      resolve(this.clearLocalStorage())
    })
  }

  monitor(onInterval: {(): void; (...args: any[]): void}, delay = 2000) {
    if (this.isAuthenticated()) {
      return window.setInterval(onInterval, delay)
    }
  }

  handleAccessTokenAuthentication(
    accessToken: string,
    expiresInSeconds: string = SIXTY_DAYS_IN_SECONDS,
  ) {
    // handle any previous location redirects here

    return this.handleNewSession(accessToken, expiresInSeconds).catch((e) => {
      if (e.isAxiosError && e.response.status === 403) {
        // do nothing, logout has been called to clear local session data
      } else {
        return Promise.reject(e)
      }
    })
  }

  handleNewSession(accessToken: string, expiresInSeconds: string) {
    return new Promise((resolve, reject) => {
      this.setSession(accessToken, expiresInSeconds).then(
        (user: any) => {
          if (user) {
            analytics.identify(user)
          }
          resolve(user)
        },
        (error) => {
          console.error(error)
          this.logout().then(() => reject(error))
        },
      )
    })
  }

  handleAuthentication() {
    return new Promise((resolve, reject) => {
      if (typeof localStorage === 'undefined') {
        reject('no localstorage')
      }
      if (typeof window !== 'undefined') {
        const [address] = window.location.href.split('#')
        const uri = `${address}${signInReturn()}`
        forgetSignInReturn()
        window.history.replaceState(
          window.history.state,
          document.title,
          window.location.pathname + window.location.search,
        )
        this.eggheadAuth.token.getToken(uri).then(
          (authResult) => {
            const user = this.handleNewSession(
              authResult.accessToken,
              authResult.data.expires_in || SIXTY_DAYS_IN_SECONDS,
            )
            resolve(user)
          },
          (error) => {
            // Not `logout`: they may never have been signed in.
            this.clearLocalStorage().then(() => reject(error))
          },
        )
      }
    })
  }

  clearLocalStorage() {
    return new Promise((resolve, reject) => {
      const removeLocalStorage = () => {
        // Someone who was never signed in keeps the id an email link gave them.
        const hadSession =
          cookie.get(ACCESS_TOKEN_KEY) ||
          cookie.get(EGGHEAD_USER_COOKIE_KEY) ||
          (typeof localStorage !== 'undefined' &&
            localStorage.getItem(USER_KEY))
        if (hadSession) forgetEndedSessionCioId()

        // IMPORTANT: path must match what was used in cookie.set (defaults to '/')
        // Without matching path AND domain, js-cookie silently fails to remove
        cookie.remove(ACCESS_TOKEN_KEY, {
          domain: process.env.NEXT_PUBLIC_AUTH_COOKIE_DOMAIN,
          path: '/',
        })

        cookie.remove(EGGHEAD_USER_COOKIE_KEY, {
          domain: process.env.NEXT_PUBLIC_AUTH_COOKIE_DOMAIN,
          path: '/',
        })

        if (typeof localStorage !== 'undefined') {
          localStorage.removeItem(ACCESS_TOKEN_KEY)
          localStorage.removeItem(EXPIRES_AT_KEY)
          localStorage.removeItem(USER_KEY)
          localStorage.removeItem(VIEWING_AS_USER_KEY)
        }

        return resolve(true)
      }

      return removeLocalStorage()
    })
  }

  isAuthenticated() {
    if (typeof localStorage === 'undefined' || typeof window === 'undefined') {
      return
    }

    const token = cookie.get(ACCESS_TOKEN_KEY)
    if (!token) {
      // Closing the browser ends viewing as somebody, but only takes the token.
      if (localStorage.getItem(VIEWING_AS_USER_KEY)) this.clearLocalStorage()
      return false
    }

    const storedExpiration = localStorage.getItem(EXPIRES_AT_KEY) || '0'
    const expiresAt = JSON.parse(storedExpiration)

    if (!expiresAt) {
      return true
    }

    const expired = new Date().getTime() > expiresAt
    if (expiresAt > 0 && expired) {
      this.logout()
    }
    return !expired
  }

  refreshUser(minimalUser = true, accessToken?: string) {
    return new Promise((resolve, reject) => {
      if (typeof localStorage === 'undefined') {
        reject('no local storage')
        return
      }

      const token = accessToken || getAccessTokenFromCookie()
      if (!token) {
        this.clearLocalStorage().then(() => resolve(null))
        return
      }

      const headers: any = {}
      headers.Authorization = `Bearer ${token}`

      http
        .get(`/api/users/current?minimal=${minimalUser}`, {
          headers,
        })
        .then(({data, status}) => {
          // Firefox can finish an aborted XHR with status 0. Axios resolves
          // that response, but it is not evidence that the token is invalid.
          if (
            status !== 200 ||
            (data !== null && (typeof data !== 'object' || Array.isArray(data)))
          ) {
            logEvent('debug', 'auth.refresh.unusable_response', {status})
            return resolve(null)
          }

          if (!this.isAuthenticated()) {
            return reject('not authenticated')
          }

          if (data === null || !data.id) {
            // Distinguish between a real user payload and the anonymous/null
            // fallback so stale auth cookies don't survive as zombie sessions.
            this.clearLocalStorage().then(() => resolve(null))
            return
          }

          analytics.identify(data)
          saveCioIdCookie(data.contact_id)
          keepCopy(USER_KEY, JSON.stringify(data))
          const userCookie = serializeUserCookie(data)
          if (userCookie) {
            cookie.set(EGGHEAD_USER_COOKIE_KEY, userCookie, {
              expires: EGGHEAD_USER_COOKIE_DAYS,
              domain: process.env.NEXT_PUBLIC_AUTH_COOKIE_DOMAIN,
              sameSite: 'lax',
              secure: process.env.NODE_ENV === 'production',
            })
          }
          resolve(data)
        })
        .catch((error) => {
          if (
            error.response?.status === 401 ||
            error.response?.status === 403
          ) {
            // Don't call logout() - it triggers state changes that cause infinite loops
            // Just clear the invalid token and resolve null
            this.clearLocalStorage().then(() => resolve(null))
          } else {
            logEvent('debug', 'auth.refresh.request_failed', {
              status: error.response?.status,
            })
            resolve(null)
          }
        })
    })
  }

  setSession(accessToken: string, expiresInSeconds: string) {
    return new Promise((resolve, reject) => {
      if (typeof localStorage === 'undefined') {
        reject('localStorage is not defined')
      }

      const now: number = new Date().getTime()

      const millisecondsInASecond = 1000
      const expiresIn = Number(expiresInSeconds)
      const safeExpiresIn =
        !isNaN(expiresIn) && expiresIn > 0
          ? expiresIn
          : Number(SIXTY_DAYS_IN_SECONDS)

      const expiresAt = safeExpiresIn * millisecondsInASecond + now

      const millisecondsInADay = 60 * 60 * 24 * 1000
      const expiresInDays = Math.floor((expiresAt - now) / millisecondsInADay)

      // If the first look at the account fails, nobody is better than the last person.
      if (cookie.get(ACCESS_TOKEN_KEY) !== accessToken) {
        localStorage.removeItem(USER_KEY)
        localStorage.removeItem(VIEWING_AS_USER_KEY)
        cookie.remove(EGGHEAD_USER_COOKIE_KEY, {
          domain: process.env.NEXT_PUBLIC_AUTH_COOKIE_DOMAIN,
          path: '/',
        })
      }
      keepCopy(ACCESS_TOKEN_KEY, accessToken)
      keepCopy(EXPIRES_AT_KEY, JSON.stringify(expiresAt))
      cookie.set(ACCESS_TOKEN_KEY, accessToken, {
        expires: expiresInDays,
        domain: process.env.NEXT_PUBLIC_AUTH_COOKIE_DOMAIN,
        sameSite: 'lax',
        secure: process.env.NODE_ENV === 'production',
      })
      reportCookieReadback('set')
      resolve(
        Promise.resolve(this.refreshUser(true, accessToken)).then(
          (user) => {
            reportCookieReadback('refresh', user)
            return user
          },
          (error) => {
            reportCookieReadback('refresh', null)
            throw error
          },
        ),
      )
    })
  }

  getAuthToken() {
    if (typeof window === 'undefined') {
      return
    }
    if (this.isAuthenticated()) {
      return cookie.get(ACCESS_TOKEN_KEY)
    }
  }

  getUser() {
    return this.getLocalUser()
  }

  getLocalUser() {
    if (typeof localStorage === 'undefined') {
      return
    }
    const user = localStorage.getItem(USER_KEY)
    if (user) {
      const parsedUser = JSON.parse(user)
      return parsedUser
    }
  }

  getUserName() {
    if (this.getLocalUser()) {
      return this.getLocalUser().name
    }
  }
}
