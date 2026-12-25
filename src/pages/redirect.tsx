import * as React from 'react'
import {auth} from '@/context/viewer-context'
import {LAST_RESOURCE_COOKIE_NAME} from '@/hooks/use-last-resource'
import cookieUtil from '@/utils/cookies'
import {
  forgetSignInReturn,
  showAsUser,
  signInReturn,
} from '@/utils/one-time-address'

function returnToLastResource() {
  const path = cookieUtil.get(LAST_RESOURCE_COOKIE_NAME)?.path
  let destination = '/'
  if (typeof path === 'string' && path.startsWith('/')) {
    try {
      const url = new URL(path, window.location.origin)
      if (
        url.origin === window.location.origin &&
        url.pathname.replace(/\/+$/, '') !== '/redirect'
      ) {
        destination = url.href
      }
    } catch {
      // An invalid saved path should not prevent signing in.
    }
  }
  // A fresh request makes the new cookie visible to both Next routers.
  window.location.replace(destination)
}

const Redirect = () => {
  const [failed, setFailed] = React.useState(false)
  const signIn = React.useRef<Promise<unknown> | null>(null)

  React.useEffect(() => {
    const callback = new URLSearchParams(signInReturn().slice(1))
    if (!signIn.current) {
      if (callback.has('error')) {
        setFailed(true)
        return
      }
      if (!callback.has('access_token')) {
        returnToLastResource()
        return
      }
      // One owner for the callback. Navigation can abort the current-user
      // request, so don't leave this page until Rails has confirmed the user.
      const member = showAsUser()
      if (member) {
        forgetSignInReturn()
        signIn.current = Promise.resolve(
          auth.becomeUser(member, callback.get('access_token')),
        )
      } else {
        signIn.current = auth.handleAuthentication()
      }
    }

    let active = true
    signIn.current.then(
      (viewer) => {
        if (!active) return
        if (viewer) returnToLastResource()
        else setFailed(true)
      },
      () => {
        if (active) setFailed(true)
      },
    )
    return () => {
      active = false
    }
  }, [])

  return (
    <main className="container mx-auto px-6 py-16 text-center">
      {failed ? (
        <p role="alert">
          That sign-in link didn’t work.{' '}
          <a className="underline" href="/login">
            Request a new link
          </a>
          .
        </p>
      ) : (
        <p role="status">Signing you in…</p>
      )}
    </main>
  )
}

Redirect.getLayout = (Page: any, pageProps: any) => {
  return <Page {...pageProps} />
}

export default Redirect
