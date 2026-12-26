import * as React from 'react'
import {AppProps, NextWebVitalsMetric} from 'next/app'
import {MDXProvider} from '@mdx-js/react'
import {ViewerProvider} from '@/context/viewer-context'
import {DefaultSeo, SocialProfileJsonLd} from 'next-seo'
import AppLayout from '@/components/app/layout'
import mdxComponents from '@/components/mdx'
import defaultSeoConfig from '@/next-seo.json'
import '@reach/listbox/styles.css'
import '@reach/dialog/styles.css'
import '@reach/tabs/styles.css'
import '../styles/index.css'
import 'highlight.js/styles/night-owl.css'
import 'react-tweet/theme.css'
import 'focus-visible'
import {CioProvider} from '@/hooks/use-cio'
import {LogRocketProvider} from '@/hooks/use-logrocket'
import RouteLoadingIndicator from '@/components/route-loading-indicator'
import {useRouter} from 'next/router'
import {ThemeProvider} from 'next-themes'
import {Toaster} from 'react-hot-toast'
import {QueryClient, QueryClientProvider} from '@tanstack/react-query'
import {ReactQueryDevtools} from '@tanstack/react-query-devtools'
import TrpcProvider from '@/app/_trpc/Provider'
import {initDebugLogger, debugLogRouteChange} from '@/lib/debug-logger'
import '@/utils/axios-request-id'

import {PostHogProvider} from 'posthog-js/react'
import PosthogClient from '@/lib/posthog-client'
import {allowsThirdPartyScripts} from '@/utils/one-time-address'
import {loadStripeScript} from '@/utils/load-stripe'
import {HeaderBannerProvider} from '@/components/app/header/banner-context'

declare global {
  interface Window {
    _cio: any
    becomeUser: any
    ga: any
    gtag: any
  }
}

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 60_000, // 60s — global default, prevents refetch storms across all queries
    },
  },
})

export function reportWebVitals(metric: NextWebVitalsMetric) {
  console.debug(`web vitals`, metric)
}

const posthog = PosthogClient.init()

const App: React.FC<React.PropsWithChildren<AppProps>> = ({
  Component,
  pageProps,
}) => {
  const AppComponent = Component as any

  const router = useRouter()

  const [state, setState] = React.useState({
    isRouteChanging: false,
    loadingKey: 0,
  })

  React.useEffect(() => {
    // A one-time address isn't a page to come back to.
    if (!allowsThirdPartyScripts()) return
    try {
      const storage = window.sessionStorage
      // Set the previous path as the value of the current path.
      const prevPath = storage.getItem('currentPath') || ''
      storage.setItem('prevPath', prevPath)
      // Set the current path value by looking at the browser's location object.
      storage.setItem('currentPath', window.location.pathname)
    } catch {
      // It can be full, or closed to us. The page works without it.
    }
  }, [router.asPath])

  React.useEffect(() => {
    initDebugLogger()
    // Stripe asks for its script on every page, to spot fraud.
    if (allowsThirdPartyScripts()) loadStripeScript().catch(() => {})
  }, [])

  React.useEffect(() => {
    const handleRouteChangeStart = (url: string) => {
      debugLogRouteChange('start', url)
      setState((prevState) => ({
        ...prevState,
        isRouteChanging: true,
        loadingKey: prevState.loadingKey ^ 1,
      }))
    }

    const handleRouteChangeEnd = (url: string) => {
      debugLogRouteChange('complete', url)
      setState((prevState) => ({
        ...prevState,
        isRouteChanging: false,
      }))
    }

    const handleRouteChangeError = (err: any, url: string) => {
      debugLogRouteChange('error', url, {error: err?.message || String(err)})
      setState((prevState) => ({
        ...prevState,
        isRouteChanging: false,
      }))
    }

    router.events.on('routeChangeStart', handleRouteChangeStart)
    router.events.on('routeChangeComplete', handleRouteChangeEnd)
    router.events.on('routeChangeError', handleRouteChangeError)

    return () => {
      router.events.off('routeChangeStart', handleRouteChangeStart)
      router.events.off('routeChangeComplete', handleRouteChangeEnd)
      router.events.off('routeChangeError', handleRouteChangeError)
    }
  }, [router.events])

  const getLayout =
    AppComponent.getLayout ||
    ((Page: any) => (
      <AppLayout>
        <Page {...pageProps} />
      </AppLayout>
    ))

  return (
    <>
      <RouteLoadingIndicator isRouteChanging={state.isRouteChanging} />
      <DefaultSeo {...defaultSeoConfig} />
      <SocialProfileJsonLd
        type="Organization"
        name="egghead.io"
        url={`${process.env.NEXT_PUBLIC_DEPLOYMENT_URL}`}
        sameAs={['https://twitter.com/eggheadio']}
      />
      <Toaster position="bottom-center" />
      <ThemeProvider attribute="class">
        <ViewerProvider>
          <LogRocketProvider>
            <CioProvider>
              <QueryClientProvider client={queryClient}>
                <TrpcProvider>
                  <HeaderBannerProvider
                    initialData={pageProps.headerBannerData}
                  >
                    <PostHogProvider client={posthog}>
                      <MDXProvider components={mdxComponents as any}>
                        {getLayout(Component, pageProps)}
                      </MDXProvider>
                      <div className="print:hidden">
                        <ReactQueryDevtools />
                      </div>
                    </PostHogProvider>
                  </HeaderBannerProvider>
                </TrpcProvider>
              </QueryClientProvider>
            </CioProvider>
          </LogRocketProvider>
        </ViewerProvider>
      </ThemeProvider>
    </>
  )
}

export default App
