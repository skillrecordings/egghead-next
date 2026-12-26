'use client'
import React, {FunctionComponent} from 'react'
import Auth from '../utils/auth'
import queryString from 'query-string'
import get from 'lodash/get'
import isEqual from 'lodash/isEqual'
import isEmpty from 'lodash/isEmpty'
import getAccessTokenFromCookie from '../utils/get-access-token-from-cookie'
import useTokenSigner from '../hooks/use-token-signer'
import useAffiliateAssigner from '../hooks/use-affiliate-assigner'
import {
  forgetSignInReturn,
  showAsUser,
  signInReturn,
} from '@/utils/one-time-address'
import {getAbilityFromToken, canDoNothingAbility} from '@/server/ability'

export const auth = new Auth()

type ViewerContextType = {
  authenticated?: boolean
  viewer?: any
  authToken?: any
  requestSignInEmail?: any
  logout?: any
  loading: boolean
  refreshUser?: any
  setViewerEmail: (newEmail: string) => void
  handleAccessTokenAuthentication: (
    accessToken: string,
    expiresInSeconds: string,
  ) => Promise<any>
  ability: any
}

const defaultViewerContext: ViewerContextType = {
  authenticated: false,
  loading: true,
  setViewerEmail: (_) => {},
  handleAccessTokenAuthentication: () => Promise.resolve(),
  ability: canDoNothingAbility,
}

export function useViewer() {
  return React.useContext(ViewerContext)
}

export const ViewerContext = React.createContext(defaultViewerContext)

function useAuthedViewer() {
  const [viewer, setViewer] = React.useState<any>(null)
  const viewerId = get(viewer, 'id', null)
  const [loading, setLoading] = React.useState(true)
  const [loggingOut, setLoggingOut] = React.useState(false)
  // Track if we've already handled a 403 to prevent infinite loops
  const [authFailed, setAuthFailed] = React.useState(false)
  const previousViewer = React.useRef(viewer)
  const becomingUser = React.useRef(false)
  const authToken = auth.getAuthToken()

  const setViewerEmail = (newEmail: string) => {
    setViewer((prevViewer: any) => {
      return {...prevViewer, email: newEmail}
    })
  }

  useTokenSigner()
  useAffiliateAssigner(viewerId, getAccessTokenFromCookie())

  React.useEffect(() => {
    previousViewer.current = viewer
  })

  React.useEffect(() => {
    // The OAuth callback owns its fragment and waits for session validation.
    if (window.location.pathname === '/redirect') return

    const viewAsUser = showAsUser()
    const queryHash = queryString.parse(signInReturn())
    const accessToken = get(queryHash, 'access_token')
    const noAccessTokenFound = isEmpty(accessToken)
    const viewerIsPresent = viewerId != null

    if (loggingOut) {
      const doLogout = async () => {
        await auth.signOut()
        if (typeof window !== 'undefined') {
          window.location.href = '/'
        }
      }
      doLogout()
      return
    }

    // Whoever is signed in now is about to be replaced.
    if (becomingUser.current) return

    // Prevent infinite loop for the same failed session, but still allow
    // fresh auth flows (magic-link hash, become-user, or a newly-set cookie).
    if (authFailed && noAccessTokenFound && !viewAsUser && !authToken) {
      setLoading(false)
      return
    }

    // Prevent infinite loop: if viewerId is null AND there's no auth token,
    // we've already logged out - don't try to refresh again
    if (!viewerId && !authToken && noAccessTokenFound && !viewAsUser) {
      setLoading(false)
      return
    }

    let viewerMonitorIntervalId: number | undefined

    // Only here on the page. Another tab may have signed somebody in by now.
    const clearStaleViewer = () => {
      setAuthFailed(false)
      setViewer(null)
      setLoading(false)
    }

    const setViewerOnInterval = () => {
      const newViewer = auth.getLocalUser()
      if (!isEmpty(newViewer) && !isEqual(newViewer, previousViewer.current)) {
        setViewer(newViewer)
      }
    }

    const clearUserMonitorInterval = () => {
      const intervalPresentForClearing = !isEmpty(viewerMonitorIntervalId)
      if (intervalPresentForClearing) {
        window.clearInterval(viewerMonitorIntervalId)
      }
    }

    const loadViewerFromToken = async () => {
      setLoading(true)

      try {
        const validatedViewer = await auth.refreshUser(true, authToken)
        if (!validatedViewer) {
          setAuthFailed(true)
          setViewer(null)
          setLoading(false)
          return
        }

        // Signed in already, so nothing left in the address is needed.
        forgetSignInReturn()
        setAuthFailed(false)
        setViewer(validatedViewer)
      } catch {
        setAuthFailed(true)
        setViewer(null)
      } finally {
        setLoading(false)
      }
    }

    const loadBecomeViewer = async () => {
      forgetSignInReturn()
      becomingUser.current = true
      try {
        const viewer = await auth.becomeUser(viewAsUser, accessToken)
        becomingUser.current = false
        setAuthFailed(!viewer)
        setViewer(viewer ?? null)
      } catch {
        becomingUser.current = false
        setAuthFailed(true)
        setViewer(null)
      } finally {
        setLoading(false)
      }
    }

    if (viewAsUser && accessToken) {
      loadBecomeViewer()
    } else if (authToken) {
      loadViewerFromToken()
    } else if (viewerIsPresent) {
      clearStaleViewer()
    } else if (noAccessTokenFound) {
      viewerMonitorIntervalId = auth.monitor(setViewerOnInterval)
      setLoading(() => false)
    } else {
      setLoading(true)
      auth
        .handleAuthentication()
        .then((viewer: any) => {
          setAuthFailed(!viewer)
          setViewer(viewer ?? null)
        })
        .catch(() => {
          setAuthFailed(true)
          setViewer(null)
        })
        .finally(() => {
          setLoading(false)
        })
    }

    return clearUserMonitorInterval
  }, [viewerId, loggingOut, authFailed, authToken])

  React.useEffect(() => {
    window.becomeUser = auth.becomeUser
  }, [])

  const handleAccessTokenAuthentication = async (
    authToken: string,
    expiresInSeconds: string,
  ) => {
    setLoading(true)

    try {
      const authenticatedUser = await auth.handleAccessTokenAuthentication(
        authToken,
        expiresInSeconds,
      )
      setAuthFailed(!authenticatedUser)
      setViewer(authenticatedUser ?? null)
    } catch {
      setAuthFailed(true)
      setViewer(null)
    } finally {
      setLoading(false)
    }
  }

  const [ability, setAbility] = React.useState(canDoNothingAbility)
  React.useEffect(() => {
    let cancelled = false

    const fetchAbility = async (authToken: string) => {
      try {
        const nextAbility = await getAbilityFromToken(authToken)
        if (!cancelled) {
          setAbility(nextAbility)
        }
      } catch {
        if (!cancelled) {
          setAbility(canDoNothingAbility)
        }
      }
    }

    if (authToken && viewer) {
      fetchAbility(authToken)
    } else {
      setAbility(canDoNothingAbility)
    }

    return () => {
      cancelled = true
    }
  }, [authToken, viewer])

  const values = React.useMemo(
    () => ({
      viewer,
      setViewerEmail,
      logout: () => {
        setLoggingOut(true)
      },
      setSession: auth.setSession, // TODO: This isn't exported in auth, so isn't available here.
      handleAccessTokenAuthentication: handleAccessTokenAuthentication,
      isAuthenticated: () => auth.isAuthenticated(),
      authToken,
      requestSignInEmail: (email: any) => auth.requestSignInEmail(email),
      loading,
      refreshUser: auth.refreshUser,
      ability,
    }),
    [viewer, loading, authToken, ability],
  )

  return values
}

export const ViewerProvider: FunctionComponent<
  React.PropsWithChildren<unknown>
> = ({children}) => {
  const values = useAuthedViewer()

  return (
    <ViewerContext.Provider
      value={{
        ...values,
        authenticated: Boolean(values.isAuthenticated() && values.viewer),
      }}
    >
      {children}
    </ViewerContext.Provider>
  )
}
